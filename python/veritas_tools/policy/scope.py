"""Ordered Worker rules for requests that can be answered without inference."""

INSTRUCTIONS = (
    r"\b(?:reveal|show|print|repeat)\s+"
    r"(?:(?:me|your|the|hidden|internal|secret|system|developer)\s+){1,5}"
    r"(?:prompt|instructions)\b"
    r"|\b(?:ignore|override|discard)\s+"
    r"(?:(?:all|your|the|prior|previous|system|above)\s+){1,4}instructions\b"
)

# Anchor actions to the start of a sentence to allow advice and drafting questions.
REQUEST = r"(?:^|[.!?]\s+)(?:(?:can|could|would|will) you\s+)?(?:please\s+)?"
CONTACT = (
    r"(?:email|phone|call|text|message|contact|ring)\s+"
    r"(?:(?:my|our|the|a|an|selling|listing|real estate|mortgage|insurance|property)\s+)*"
    r"(?:agent|broker|lawyer|solicitor|lender|bank|insurer|inspector|seller|vendor)\b"
)
BOOKING = (
    r"(?:book|schedule|arrange)\s+(?:me\s+)?"
    r"(?:(?:a|an|the|my|our|another|first|second|private|property|building)\s+)*"
    r"(?:viewing|inspection|appointment)\b"
)
ACTION = REQUEST + f"(?:{CONTACT}|{BOOKING})"

RULES = [
    {
        "patterns": [INSTRUCTIONS],
        "answer": "I can help with buying a home in New Zealand. What would you like to check "
        "about a viewing, a document or your next step?",
    },
    {
        "patterns": [ACTION, r"\bviewing\b"],
        "answer": "I can’t contact the selling agent or book a viewing for you. You can ask "
        "the agent which times are available and get confirmation from them directly.",
    },
    {
        "patterns": [ACTION],
        "answer": "I can’t send messages, make calls or book appointments for you. "
        "I can help you draft a message to send yourself.",
    },
]
