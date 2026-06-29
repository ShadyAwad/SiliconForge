import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { validateProductCompatibility } from './compatibility.js';
import { pool, withClient } from './db/pool.js';

function normalizeCartItems(cartItems) {
  const quantitiesByProduct = new Map();

  for (const item of cartItems) {
    if (!item?.productId || !Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Each cart item must include productId and a positive integer quantity.');
    }

    quantitiesByProduct.set(
      item.productId,
      (quantitiesByProduct.get(item.productId) ?? 0) + item.quantity
    );
  }

  return [...quantitiesByProduct.entries()].map(([productId, quantity]) => ({
    productId,
    quantity
  }));
}

export async function reserveInventory(userId, cartItems) {
  const normalizedItems = normalizeCartItems(cartItems);

  if (!normalizedItems.length) {
    throw new Error('Cannot reserve an empty cart.');
  }

  return withClient(async (client) => {
    await client.query('BEGIN');

    try {
      const productIds = normalizedItems.map((item) => item.productId);
      const requestedQuantities = new Map(
        normalizedItems.map((item) => [item.productId, item.quantity])
      );

      const lockedProducts = await client.query(
        `
        SELECT id, stock_on_hand, reserved_stock
        FROM products
        WHERE id = ANY($1::uuid[])
        ORDER BY id
        FOR UPDATE
        `,
        [productIds]
      );

      // FOR UPDATE serializes reservations touching the same rows, so two carts
      // cannot both observe the same available stock and over-reserve it.
      if (lockedProducts.rowCount !== productIds.length) {
        throw new Error('One or more products do not exist.');
      }

      for (const product of lockedProducts.rows) {
        const requestedQuantity = requestedQuantities.get(product.id);
        const available = product.stock_on_hand - product.reserved_stock;

        if (available < requestedQuantity) {
          throw new Error(`Insufficient stock for product ${product.id}.`);
        }
      }

      const reservationResult = await client.query(
        `
        INSERT INTO inventory_reservations (user_id)
        VALUES ($1::uuid)
        RETURNING id, user_id, status, created_at, expires_at
        `,
        [userId]
      );
      const reservation = reservationResult.rows[0];

      const reservedProducts = [];

      for (const product of lockedProducts.rows) {
        const quantity = requestedQuantities.get(product.id);

        const updateResult = await client.query(
          `
          UPDATE products
          SET reserved_stock = reserved_stock + $2::integer,
              updated_at = now()
          WHERE id = $1::uuid
          RETURNING id, stock_on_hand, reserved_stock
          `,
          [product.id, quantity]
        );

        const updatedProduct = updateResult.rows[0];

        await client.query(
          `
          INSERT INTO inventory_reservation_items (
            reservation_id,
            product_id,
            quantity
          )
          VALUES ($1::uuid, $2::uuid, $3::integer)
          `,
          [reservation.id, product.id, quantity]
        );

        await client.query(
          `
          INSERT INTO inventory_ledger (
            product_id,
            reservation_id,
            user_id,
            movement_type,
            quantity_delta,
            stock_on_hand_after,
            reserved_stock_after,
            available_stock_after,
            metadata
          )
          VALUES (
            $1::uuid,
            $2::uuid,
            $3::uuid,
            'reservation_created',
            $4::integer,
            $5::integer,
            $6::integer,
            $7::integer,
            $8::jsonb
          )
          `,
          [
            product.id,
            reservation.id,
            userId,
            -quantity,
            updatedProduct.stock_on_hand,
            updatedProduct.reserved_stock,
            updatedProduct.stock_on_hand - updatedProduct.reserved_stock,
            JSON.stringify({ reason: 'cart_inventory_reservation' })
          ]
        );

        reservedProducts.push({
          productId: product.id,
          quantity,
          stockOnHandAfter: updatedProduct.stock_on_hand,
          reservedStockAfter: updatedProduct.reserved_stock
        });
      }

      await client.query('COMMIT');

      return {
        reservation,
        items: reservedProducts
      };
    } catch (error) {
      // Reservation rows, product counters, and audit entries roll back together.
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);

  response.writeHead(statusCode, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  response.end(body);
}

async function readJsonBody(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  const rawBody = Buffer.concat(chunks).toString('utf8');
  return rawBody ? JSON.parse(rawBody) : {};
}

async function listProducts() {
  const { rows } = await pool.query(`
    SELECT
      id,
      sku,
      name,
      component_type,
      stock_on_hand,
      reserved_stock,
      price_cents,
      created_at,
      updated_at
    FROM products
    ORDER BY created_at DESC, name ASC
    LIMIT 100
  `);

  return rows;
}

async function handleApiRequest(request, response) {
  const url = new URL(request.url, 'http://localhost');

  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    response.end();
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    await pool.query('SELECT 1');
    sendJson(response, 200, {
      ok: true,
      database: 'connected',
      service: 'inventory'
    });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/products') {
    const products = await listProducts();
    sendJson(response, 200, { products });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/reservations') {
    const body = await readJsonBody(request);
    const reservation = await reserveInventory(body.userId, body.cartItems ?? []);
    sendJson(response, 201, reservation);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/compatibility') {
    const body = await readJsonBody(request);
    const result = await validateProductCompatibility(
      body.cartProductIds ?? [],
      body.requestedProductId
    );
    sendJson(response, 200, result);
    return;
  }

  sendJson(response, 404, { error: 'Not found' });
}

export function createInventoryServer() {
  return createServer(async (request, response) => {
    try {
      await handleApiRequest(request, response);
    } catch (error) {
      const statusCode = error instanceof SyntaxError ? 400 : 500;
      sendJson(response, statusCode, {
        error: error.message || 'Inventory server error'
      });
    }
  });
}

function isMainModule() {
  return process.argv[1] === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const port = Number.parseInt(process.env.PORT ?? '3001', 10);
  const host = process.env.HOST ?? '127.0.0.1';
  const server = createInventoryServer();

  server.listen(port, host, () => {
    console.log(`Inventory API listening at http://${host}:${port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
