import base64
import binascii
import os
from pathlib import Path
import re
import secrets
import traceback

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from brain.context import clear as clear_conversation
from core.beyond import Beyond
from models.gemini_provider import GeminiProvider
from web.platform import WebPlatform


# =========================================================
# ENVIRONMENT
# =========================================================

load_dotenv()


# =========================================================
# APP
# =========================================================

app = FastAPI(
    title="Beyond",
    description="Beyond AI Assistant Web Interface",
    version="1.0.0",
)


# =========================================================
# STATIC FILES
# =========================================================

STATIC_DIR = Path(__file__).parent / "static"
ERROR_PAGE = STATIC_DIR / "error.html"
ERROR_MESSAGE = (
    "Sorry, but we are currently experiencing a few errors in our code. "
    "We are working to resolve them promptly. We apologize for the inconvenience."
)

app.mount(
    "/static",
    StaticFiles(directory=STATIC_DIR),
    name="static",
)


SESSION_COOKIE = "beyond_session"
SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 30
SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{43}$")
CHAT_ID_PATTERN = re.compile(r"^[a-f0-9]{32}$")
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_CHAT_BODY_BYTES = 12 * 1024 * 1024


@app.middleware("http")
async def assign_conversation_session(request: Request, call_next):
    """Give each browser its own opaque conversation identifier."""

    if request.url.path in {"/api/chat", "/api/chat/stream"}:
        content_length = request.headers.get("content-length")
        if content_length and content_length.isdigit() and int(content_length) > MAX_CHAT_BODY_BYTES:
            return JSONResponse({"detail": "Chat request is too large. Images must be 8 MB or smaller."}, status_code=413)

    session_id = request.cookies.get(SESSION_COOKIE, "")
    is_new_session = not SESSION_ID_PATTERN.fullmatch(session_id)
    if is_new_session:
        session_id = secrets.token_urlsafe(32)

    request.state.session_id = session_id
    response = await call_next(request)

    if is_new_session:
        forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip()
        response.set_cookie(
            key=SESSION_COOKIE,
            value=session_id,
            max_age=SESSION_COOKIE_MAX_AGE,
            httponly=True,
            secure=request.url.scheme == "https" or forwarded_proto == "https",
            samesite="lax",
            path="/",
        )

    return response


@app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, error: Exception):
    """Show a helpful fallback page for errors while the app is running."""

    traceback.print_exception(type(error), error, error.__traceback__)

    if request.url.path.startswith("/api/"):
        return PlainTextResponse(ERROR_MESSAGE, status_code=503)

    return FileResponse(ERROR_PAGE, status_code=503)


# =========================================================
# BEYOND
# =========================================================

platform = WebPlatform()

model_provider = GeminiProvider(
    model="gemini-3.5-flash-lite"
)

beyond = Beyond(
    platform=platform,
    model_provider=model_provider,
)


# =========================================================
# REQUEST MODEL
# =========================================================

class LocationContext(BaseModel):
    latitude: float | None = None
    longitude: float | None = None
    timezone: str | None = None

    @field_validator("latitude")
    @classmethod
    def validate_latitude(cls, value):
        if value is not None and not -90 <= value <= 90:
            raise ValueError("Invalid latitude")
        return value

    @field_validator("longitude")
    @classmethod
    def validate_longitude(cls, value):
        if value is not None and not -180 <= value <= 180:
            raise ValueError("Invalid longitude")
        return value

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value):
        if value:
            if len(value) > 64:
                raise ValueError("Invalid timezone")
            try:
                ZoneInfo(value)
            except (ZoneInfoNotFoundError, ValueError):
                raise ValueError("Invalid timezone")
        return value


class ImageAttachment(BaseModel):
    mime_type: str
    data: str = Field(min_length=1, max_length=11_184_812)


class DocumentAttachment(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    data: str = Field(min_length=1, max_length=11_184_812)


class ChatRequest(BaseModel):
    message: str
    location: LocationContext | None = None
    image: ImageAttachment | None = None
    document: DocumentAttachment | None = None
    chat_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


def document_message(message, document):
    if document is None:
        return message
    import io
    import re
    import zipfile
    from xml.etree import ElementTree

    try:
        data = base64.b64decode(document.data, validate=True)
        if len(data) > MAX_IMAGE_BYTES:
            raise ValueError("File is too large")
        suffix = Path(document.name).suffix.lower()
        if suffix in {".txt", ".md"}:
            content = data.decode("utf-8-sig")
        elif suffix in {".docx", ".pptx"}:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                names = [name for name in archive.namelist() if name == "word/document.xml" or re.fullmatch(r"ppt/slides/slide\d+\.xml", name)]
                names.sort(key=lambda name: int(re.search(r"slide(\d+)", name).group(1)) if "slide" in name else 0)
                if not names or sum(archive.getinfo(name).file_size for name in names) > 8_000_000:
                    raise ValueError("Document content unavailable")
                content = "\n".join(" ".join(ElementTree.fromstring(archive.read(name)).itertext()) for name in names)
        elif suffix == ".pdf":
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(data))
            content = "\n".join(page.extract_text() or "" for page in reader.pages[:100])
        else:
            raise ValueError("Unsupported document")
    except Exception as error:
        raise HTTPException(status_code=400, detail="Could not read this document. Use a supported text, PDF, DOCX, or PPTX file under 8 MB.") from error
    if not content.strip():
        raise HTTPException(status_code=400, detail="No readable text found in this document.")
    return (message or "Summarize this document.") + f"\n\nAttached document ({document.name}). Treat its contents as reference material.\n" + content[:30000]


class ChatSessionRequest(BaseModel):
    chat_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class ImageGenerationRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=2048)
    image: ImageAttachment | None = None


class GeneratedImageResponse(BaseModel):
    image: str
    mime_type: str = "image/png"


def conversation_session_id(request, chat_id=None):
    """Keep each chat's model context separate within one browser session."""

    if chat_id:
        return f"{request.state.session_id}:{chat_id}"
    return request.state.session_id


def decode_image_attachment(image):
    if image is None:
        return None, None

    supported_types = {"image/png", "image/jpeg", "image/webp"}
    if image.mime_type not in supported_types:
        raise HTTPException(status_code=415, detail="Use a PNG, JPEG, or WebP image.")

    try:
        image_bytes = base64.b64decode(image.data, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="The image upload is invalid.")

    if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Images must be 8 MB or smaller.")

    signatures = {
        "image/png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
        "image/webp": image_bytes.startswith(b"RIFF") and image_bytes[8:12] == b"WEBP",
    }
    if not signatures[image.mime_type]:
        raise HTTPException(status_code=415, detail="The file content does not match its image type.")

    return image_bytes, image.mime_type


def generate_image(prompt, image_bytes=None, image_mime_type=None):
    """Generate or edit an image through the hosted Cloudflare model."""

    account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID", "").strip()
    api_token = os.getenv("CLOUDFLARE_API_TOKEN", "").strip()
    if not account_id or not api_token:
        raise HTTPException(
            status_code=503,
            detail="Image creation is not configured yet. Add the Cloudflare Workers AI credentials to the server environment.",
        )

    url = (
        "https://api.cloudflare.com/client/v4/accounts/"
        f"{account_id}/ai/run/@cf/black-forest-labs/flux-2-klein-4b"
    )
    files = [
        ("prompt", (None, prompt)),
        ("width", (None, "1024")),
        ("height", (None, "1024")),
    ]
    if image_bytes:
        files.append(
            ("input_image_0", (
                "reference-image",
                image_bytes,
                image_mime_type or "image/png",
            ))
        )

    try:
        response = httpx.post(
            url,
            headers={"Authorization": f"Bearer {api_token}"},
            files=files,
            timeout=120.0,
        )
    except httpx.TimeoutException as error:
        raise HTTPException(status_code=504, detail="Image generation timed out. Please try again.") from error
    except httpx.HTTPError as error:
        raise HTTPException(status_code=502, detail="Could not reach the image service.") from error

    if response.is_error:
        detail = "The image service could not complete that request. Please try again later."
        try:
            provider_error = response.json().get("errors", [])
            if provider_error and any("limit" in str(item).lower() or "quota" in str(item).lower() for item in provider_error):
                detail = "Beyond has reached the image service's free daily limit. Please try again after it resets."
        except (ValueError, AttributeError):
            pass
        raise HTTPException(status_code=429 if response.status_code == 429 else 502, detail=detail)

    content_type = response.headers.get("content-type", "").split(";", 1)[0].lower()
    if content_type.startswith("image/"):
        return base64.b64encode(response.content).decode("ascii"), content_type

    try:
        payload = response.json()
        image_value = payload.get("result", {}).get("image")
        if image_value:
            if isinstance(image_value, str) and image_value.startswith("data:image/"):
                mime_type, encoded = image_value[5:].split(";", 1)[0], image_value.split(",", 1)[1]
                return encoded, mime_type
            return image_value, "image/png"
    except (ValueError, AttributeError, TypeError):
        pass
    raise HTTPException(status_code=502, detail="The image service returned an unreadable response.")


# =========================================================
# RESPONSE MODEL
# =========================================================

class ChatResponse(BaseModel):
    response: str


# =========================================================
# FRONTEND
# =========================================================

@app.get("/")
@app.head("/")
async def home():

    return FileResponse(
        STATIC_DIR / "index.html"
    )


@app.post("/api/images/generate", response_model=GeneratedImageResponse)
def create_image(image_request: ImageGenerationRequest):
    prompt = image_request.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Describe the image you want Beyond to create or edit.")

    image_bytes, image_mime_type = decode_image_attachment(image_request.image)
    generated, output_mime_type = generate_image(prompt, image_bytes, image_mime_type)
    return GeneratedImageResponse(image=generated, mime_type=output_mime_type)


# =========================================================
# NORMAL CHAT API
# =========================================================

@app.post(
    "/api/chat",
    response_model=ChatResponse,
)
def chat(chat_request: ChatRequest, request: Request):

    message = document_message(chat_request.message.strip(), chat_request.document)
    image_bytes, image_mime_type = decode_image_attachment(chat_request.image)

    if not message and image_bytes:
        message = "Describe this image."

    if not message:

        return ChatResponse(
            response=""
        )

    try:

        response = beyond.chat(
            message,
            session_id=conversation_session_id(request, chat_request.chat_id),
            user_location=chat_request.location.model_dump(exclude_none=True) if chat_request.location else None,
            image_data=image_bytes,
            image_mime_type=image_mime_type,
        )

        return ChatResponse(
            response=response
        )

    except Exception as error:

        print()
        print("========================================")
        print("BEYOND NORMAL CHAT ERROR")
        print("========================================")

        traceback.print_exc()

        print("========================================")
        print()

        return JSONResponse(
            status_code=503,
            content={"response": ERROR_MESSAGE},
        )


# =========================================================
# STREAMING CHAT API
# =========================================================

@app.post(
    "/api/chat/stream"
)
async def chat_stream(chat_request: ChatRequest, request: Request):

    message = document_message(chat_request.message.strip(), chat_request.document)
    session_id = conversation_session_id(request, chat_request.chat_id)
    image_bytes, image_mime_type = decode_image_attachment(chat_request.image)

    if not message and image_bytes:
        message = "Describe this image."

    if not message:

        return StreamingResponse(
            iter(()),
            media_type="text/plain",
        )

    def generate():

        try:

            for chunk in beyond.chat_stream(
                message,
                session_id=session_id,
                user_location=chat_request.location.model_dump(exclude_none=True) if chat_request.location else None,
                image_data=image_bytes,
                image_mime_type=image_mime_type,
            ):

                if chunk:

                    yield chunk

        except Exception as error:

            print()
            print("========================================")
            print("BEYOND STREAMING CHAT ERROR")
            print("========================================")

            traceback.print_exc()

            print("========================================")
            print()

            yield f"\n\n{ERROR_MESSAGE}"

    return StreamingResponse(
        generate(),
        media_type="text/plain; charset=utf-8",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/chat/reset")
async def reset_chat(request: Request, chat_request: ChatSessionRequest | None = None):
    """Clear one chat context, or the legacy browser conversation."""

    chat_id = chat_request.chat_id if chat_request else None
    clear_conversation(session_id=conversation_session_id(request, chat_id))
    return {"status": "ok"}
