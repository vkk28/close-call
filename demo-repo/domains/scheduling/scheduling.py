"""Fictional recurring appointment scheduler for Close Call multi-domain playground (#14).

Preserves 09:00 local wall-clock time across DST transitions (SP = spring forward, FL = fall back)
and deduplicates adjacent retries of the same occurrence.
"""


def schedule_appointments(days: list[str]) -> list[str]:
    slots: list[str] = []
    for idx, day in enumerate(days):
        is_retry = idx > 0 and days[idx - 1] == day
        if is_retry:
            continue
        slots.append(f"{day}@09:00")
    return slots
