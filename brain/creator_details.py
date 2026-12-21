import os
from datetime import date, datetime
from zoneinfo import ZoneInfo


def creator_birth_details():
    try:
        born = date.fromisoformat(os.environ.get("BEYOND_CREATOR_BIRTH_DATE", "").strip())
    except ValueError:
        return ""
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    if born > today:
        return ""
    age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
    return f"His birth date is {born.strftime('%B')} {born.day}, {born.year}, and he is {age} years old."
