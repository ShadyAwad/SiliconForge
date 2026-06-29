# The Bare-Metal Exchange

Specialized marketplace scaffold for local AI hardware components and system modifications.

## Modules

- `src/backend/db/schema.sql` defines raw PostgreSQL tables, compatibility rules, inventory reservations, and the append-friendly inventory ledger indexes.
- `src/backend/compatibility.js` exports a CTE-based compatibility validation query and helper.
- `src/backend/inventory.js` exports `reserveInventory(userId, cartItems)`, using explicit transactions and row-level locks.
- `src/frontend/components/SiliconBackground.jsx` provides a high-DPI React canvas background with cleanup-safe animation lifecycle handling.

## Database Setup

Set `DATABASE_URL`, then run:

```bash
npm run db:migrate
```

## Inventory Reservation Shape

```js
await reserveInventory(userId, [
  { productId: '7b3d6e1f-8d2f-4d35-bdbd-8f530c76e61a', quantity: 1 },
  { productId: '4e7ed71d-0fb4-4036-8c8d-f9ff2750388a', quantity: 2 }
]);
```

The reservation, inventory update, reservation items, and ledger rows all commit or roll back as one unit.
