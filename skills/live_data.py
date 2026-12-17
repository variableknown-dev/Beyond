import re


class LiveDataRouting:
    """Intent guard shared by skills that fetch changing, external data.

    Subclasses implement ``matches_live_request`` and add feature-specific
    ``LIVE_INTENT_PATTERNS`` for implicit lookup phrasing (for example,
    "weather in Tokyo"). General questions fall through to normal chat unless
    their wording signals a live lookup.
    """

    LIVE_INTENT_PATTERNS = ()

    GENERAL_QUESTION_PATTERNS = (
        r"^\s*(?:please\s+)?(?:define|definition\s+of|meaning\s+of)\b",
        r"^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:what|who)\s+(?:is|are|was|were|does|do)\b",
        r"^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:explain|describe)\b",
        r"^\s*(?:please\s+)?tell\s+me\s+about\b",
        r"^\s*(?:please\s+)?how\s+(?:does|do|did)\b",
    )

    EDUCATIONAL_QUESTION_PATTERNS = (
        r"^\s*(?:please\s+)?(?:define|definition\s+of|meaning\s+of)\b",
        r"\bwhat\s+does\b.+\bmean\b",
        r"^\s*(?:please\s+)?(?:explain|describe)\b",
        r"^\s*(?:please\s+)?how\s+(?:does|do)\b.+\bwork\b",
    )

    EXPLICIT_LIVE_PATTERNS = (
        r"\b(?:current|currently|today|tonight|tomorrow|this\s+week|right\s+now|latest|recent|breaking|live|real[- ]?time|as\s+of)\b",
        r"\b(?:search|look\s+up|lookup|find\s+sources|research)\b",
        r"\b(?:near\s+me|nearby|local\s+news|in\s+my\s+(?:location|area))\b",
        r"\b(?:current\s+affairs?|current\s+events?|latest\s+news|recent\s+news|breaking\s+news)\b",
    )

    FRESHNESS_PATTERNS = (
        r"\b(?:current|currently|today|tonight|tomorrow|this\s+week|right\s+now|latest|recent|breaking|live|real[- ]?time|as\s+of)\b",
    )

    def can_handle(self, user_input):
        text = user_input.strip()
        if not self.matches_live_request(text):
            return False

        intent_text = re.sub(
            r"^\s*(?:(?:hi|hey|hello|okay|ok|actually|well|i\s+(?:mean|meant|was\s+asking))\b[\s,:-]*|"
            r"(?:can|could|would)\s+you\s+|please\s+)+",
            "",
            text,
            flags=re.IGNORECASE,
        )

        general_question = any(
            re.search(pattern, intent_text, re.IGNORECASE)
            for pattern in self.GENERAL_QUESTION_PATTERNS
        )
        if not general_question:
            return True

        explicitly_live = any(
            re.search(pattern, text, re.IGNORECASE)
            for pattern in self.EXPLICIT_LIVE_PATTERNS + self.LIVE_INTENT_PATTERNS
        )
        explicitly_searching = re.search(
            r"\b(?:search|look\s+up|lookup|find\s+sources|research)\b",
            text,
            re.IGNORECASE,
        )
        freshness_cue = any(
            re.search(pattern, text, re.IGNORECASE)
            for pattern in self.FRESHNESS_PATTERNS
        )
        educational_question = any(
            re.search(pattern, intent_text, re.IGNORECASE)
            for pattern in self.EDUCATIONAL_QUESTION_PATTERNS
        )

        # Strong teaching/definition wording stays in chat unless the user
        # explicitly requests a search or includes a freshness cue. Feature
        # nouns alone ("stock", "weather", "forecast") do not imply lookup.
        if educational_question and not explicitly_searching and not freshness_cue:
            return False

        return explicitly_live

    def matches_live_request(self, user_input):
        raise NotImplementedError("Live-data skills must define their request matcher.")
