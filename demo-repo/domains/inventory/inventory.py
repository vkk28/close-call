"""Fictional stock reservation ledger for Close Call multi-domain playground (#14).

Warehouse starts with 10 units; each distinct reservation deducts 3 units (max 2 reservations).
Corrected behavior: idempotent per distinct reservation ID.
"""


def reserve_stock(requests: list[str], initial_stock: int = 10, unit_qty: int = 3) -> tuple[list[str], int]:
    reserved: list[str] = []
    for req_id in requests:
        if len(reserved) == 2:
            break
        if req_id in reserved:
            continue
        reserved.append(req_id)
    return reserved, initial_stock - len(reserved) * unit_qty
