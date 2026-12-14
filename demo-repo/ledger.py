"""Fictional capture ledger for the Close Call discovery-regression demo repository.

Corrected behavior: one effect per distinct authorized operation, up to a two-effect ($60) cap.
Patches in .closecall/challenges/01DEMO_CHALLENGE_RETRY0001/ revert this file to the
original bug (apply every attempt) or the overcorrection (one capture per order).
"""


def effects(requests: str) -> str:
    entries = ""
    for op in requests:
        if len(entries) == 2:  # Two $30 effects exhaust the fictional $60 cap.
            break
        if op in entries:
            continue
        entries += op
    return entries
