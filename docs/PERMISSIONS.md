# Permissions

The complete authorisation model. Enforcement mechanics are in `ARCHITECTURE.md` §5;
this is the reference for what exists and what each role gets.

---

## Shape

```
Organisation  ──  the tenant. Billing account. RLS boundary.
   └── Store  ──  an outlet or godown
        └── Membership (user × store × role × extra grants)
```

A membership with `store_id = NULL` means **all stores in the org**, including
stores created later. That is the owner's default and should be rare otherwise.

## Permission strings

`resource.action`. Flat namespace, checked by exact string. No wildcards, no
hierarchy — hierarchical permission systems are where privilege-escalation bugs
live, and a flat list is auditable by reading it.

### Billing
| Permission | Grants |
|---|---|
| `invoice.create` | Make a sale |
| `invoice.edit` | Correct a bill: cancels it and issues a replacement; the original is kept |
| `invoice.view` | See invoices made by anyone |
| `invoice.view.own` | See only invoices they made |
| `invoice.cancel` | Cancel an issued invoice (writes a reversal, never deletes) |
| `invoice.reprint` | Reprint a past invoice |
| `price.override` | Set an arbitrary line price at billing. **Every use is audited** |
| `price.wholesale` | Manually put a line or bill on the wholesale tier. Not needed when the party or quantity already triggers it |
| `discount.apply` | Apply a discount |
| `sale.credit` | Sell on credit (creates a khata debit) |

### Catalogue and stock
| Permission | Grants |
|---|---|
| `item.view` | See items and selling prices |
| `item.manage` | Create, edit, delete items |
| `cost.view` | **See purchase price and margin anywhere in the product** |
| `stock.view` | See stock levels |
| `stock.adjust` | Adjust stock. Requires a reason; audited |
| `stock.transfer` | Move stock between stores |

### Khata
| Permission | Grants |
|---|---|
| `khata.view` | See parties and balances |
| `khata.write` | Add debit/credit entries |
| `khata.remind` | Send payment reminders |

### Money and reporting
| Permission | Grants |
|---|---|
| `expense.view` / `expense.manage` | Expenses |
| `report.sales.view` | Sales reports (revenue, no cost) |
| `report.pnl.view` | **P&L, gross margin, profitability** |
| `money.view` | Money screen: drawer and bank balances, cashflow, the money plan |
| `money.manage` | Record stock purchases, owner money in/out, transfers, counts, GST paid; undo them; edit the money plan |
| `report.gst.view` | GST summary |
| `cash.reconcile` | Close the drawer, record variance |

### Administration
| Permission | Grants |
|---|---|
| `user.view` / `user.manage` | See / invite, edit, revoke staff |
| `role.manage` | Create and edit custom roles |
| `store.manage` | Create and edit stores |
| `settings.manage` | Shop identity, invoice series, tax config |
| `device.manage` | Enrol and revoke devices |
| `audit.view` | Read the audit log |
| `data.export` | Export org data |
| `billing.manage` | Subscription and plan |

---

## Role presets

Presets are starting points. Any permission can be added or removed per membership;
`permissions` on `memberships` holds the delta.

| Permission | OWNER | MANAGER | CASHIER | ACCOUNTANT | STOCK_CLERK | VIEWER |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| `invoice.create` | ● | ● | ● | | | |
| `invoice.edit` | ● | ● | | | | |
| `invoice.view` | ● | ● | own | ● | | ● |
| `invoice.cancel` | ● | ● | | | | |
| `invoice.reprint` | ● | ● | ● | ● | | |
| `price.override` | ● | ● | | | | |
| `price.wholesale` | ● | ● | | | | |
| `discount.apply` | ● | ● | ● | | | |
| `sale.credit` | ● | ● | ● | | | |
| `item.view` | ● | ● | ● | ● | ● | ● |
| `item.manage` | ● | ● | | | ● | |
| **`cost.view`** | ● | ● | | ● | | |
| `stock.view` | ● | ● | ● | | ● | ● |
| `stock.adjust` | ● | ● | | | ● | |
| `stock.transfer` | ● | ● | | | ● | |
| `khata.view` | ● | ● | ● | ● | | ● |
| `khata.write` | ● | ● | ● | ● | | |
| `khata.remind` | ● | ● | | ● | | |
| `expense.manage` | ● | ● | | ● | | |
| `report.sales.view` | ● | ● | | ● | | ● |
| **`report.pnl.view`** | ● | ● | | ● | | |
| `money.view` | ● | | | | | |
| `money.manage` | ● | | | | | |
| `report.gst.view` | ● | ● | | ● | | |
| `cash.reconcile` | ● | ● | ● | | | |
| `user.manage` | ● | ● | | | | |
| `role.manage` | ● | | | | | |
| `store.manage` | ● | | | | | |
| `settings.manage` | ● | ● | | | | |
| `device.manage` | ● | ● | | | | |
| `audit.view` | ● | ● | | ● | | |
| `data.export` | ● | | | ● | | |
| `billing.manage` | ● | | | | | |

The two bold rows are the commercially important ones. A cashier seeing purchase
price is a well-known reason shop owners abandon billing software (`RESEARCH/001`),
and no competitor markets granular control of it.

---

## Rules that are not in the table

1. **OWNER cannot be locked out.** An org always has at least one active OWNER
   membership; removing the last one is refused.
2. **No privilege escalation.** A user cannot grant a permission they do not
   themselves hold. Enforced server-side on every membership write.
3. **`invoice.view.own`** narrows rather than grants — if both it and `invoice.view`
   are present, the broader wins.
4. **Revocation is immediate.** Permissions are read from `memberships` per request,
   never from a token (ADR-010). Revoking a membership also revokes that user's
   device enrolments, which kills their offline invoice series.
5. **Audited regardless of permission:** `price.override`, `price.wholesale`,
   `stock.adjust`,
   `invoice.cancel`, every membership change, every settings change, and every read
   of `report.pnl.view`. Reading margin is worth logging.
6. **Offline degradation.** A device caches the permission set it was enrolled with.
   Offline, it enforces that cached set. It refuses to *widen* permissions offline,
   and a revoked device fails closed on its next sync attempt — with an outer bound
   of 24 hours before it stops issuing invoices without contact.

Rule 6 is the honest weak point of offline-first: a cashier fired at 9am on a device
with no signal keeps their cached access until the device reconnects or the 24-hour
timer expires. The alternative — refusing to bill offline — defeats the product.
The 24-hour bound is the compromise and it is a deliberate, recorded trade-off.

---

## Verified by

- A test per role asserting the preset matrix above, so a drift in defaults fails CI.
- A privilege-escalation test: for every permission, a user lacking it cannot grant it.
- `tools/rls-audit.ts` proves the org boundary independently of any of this — even a
  total authorisation failure cannot cross tenants.
