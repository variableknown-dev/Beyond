import os
import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

from skills.base import Skill


class CreatorSkill(Skill):
    name = "Creator"
    description = "Answers questions about Beyond's creator and origin."

    def can_handle(self, user_input):
        text = user_input.lower().strip()
        return bool(re.search(
            r"\b(?:who\s+(?:(?:created|made|built|developed|founded)\s+(?:you|beyond|this\s+(?:project|chatbot|ai))|is\s+your\s+creator)|"
            r"(?:how|why)\s+(?:were\s+you\s+(?:created|made|built|developed)|"
            r"did\s+(?:you|beyond|the\s+project)\s+(?:start|begin|come\s+about)|"
            r"was\s+(?:beyond|this\s+project|the\s+project|the\s+chatbot|you)\s+(?:created|made|built|developed|started))|"
            r"(?:your|beyond's|the\s+project's)\s+(?:origin|backstory|creator)|"
            r"(?:when\s+did\s+(?:beyond|you|the\s+project)\s+(?:start|begin))|"
            r"(?:when\s+was\s+your\s+creator\s+born)|"
            r"(?:how\s+old\s+is|when\s+was|what\s+is\s+the\s+birthday\s+of)\s+(?:your|the)\s+creator)\b", text
        ))

    def execute(self, user_input, model_provider=None):
        text = user_input.lower()
        today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
        start = date(2025, 12, 28)
        years = today.year - start.year - ((today.month, today.day) < (start.month, start.day))
        elapsed = (f"{years} {'year' if years == 1 else 'years'}" if years > 0
                   else f"{max(0, (today - start).days)} days")
        story = (
            "In 2025, Pravit worked with two other students at a school science fair. "
            "Their group leader and the team built an AI that estimated how a person was feeling "
            "using computer vision. The experience inspired Pravit to build his own chatbot. "
            "He originally named it after his girlfriend, then changed the name to protect her privacy. "
            "He chose Beyond because the project went beyond what he had imagined. "
            f"The project began on December 28, 2025, {elapsed} ago."
        )
        link = "https://github.com/variableknown-dev/Beyond"
        if re.search(r"\bwhy\b", text):
            return story
        if re.search(r"\b(?:how\s+(?:were|was)|how\s+did|origin|backstory|when\s+did)\b", text):
            return f"{story}\n\nProject: {link}"
        details = [f"Beyond was created by **Pravit Shettigar**, also known as **Variable-Known**."]
        try:
            born = date.fromisoformat(os.getenv("BEYOND_CREATOR_BIRTH_DATE", "").strip())
            if born <= today:
                age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
                details.append(f"His birth date is {born.strftime('%B')} {born.day}, {born.year}, and he is {age} years old.")
        except ValueError:
            pass
        details.extend([story, f"Project: {link}"])
        return "\n\n".join(details)
