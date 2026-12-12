"""Rank public topics where their feedback lives, inside the Durable Object."""

SEEDS = ["inspect-1", "budget-2", "deposit-1", "decide-6"]
MAX_TOPICS = 2

# Bind day, day, limit. Keep the inclusive historical window and stable tie-break.
RANK_TOPICS = """
SELECT topic,
       SUM(CASE WHEN vote = -1 THEN 2 ELSE 0 END
           + CASE WHEN mode NOT IN ('assistant', 'cached') THEN 1 ELSE 0 END) AS trouble
FROM replies
WHERE topic IS NOT NULL AND day BETWEEN date(?, '-7 days') AND ?
GROUP BY topic
HAVING trouble > 0
ORDER BY trouble DESC, topic
LIMIT ?
"""
