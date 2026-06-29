import { withClient } from './db/pool.js';

export const compatibilityValidationSql = `
WITH cart_products AS (
  SELECT *
  FROM products
  WHERE id = ANY($1::uuid[])
),
requested_product AS (
  SELECT *
  FROM products
  WHERE id = $2::uuid
),
product_scope AS (
  SELECT * FROM cart_products
  UNION ALL
  SELECT * FROM requested_product
),
pairings AS (
  SELECT cart_products AS source_product, requested_product AS target_product
  FROM cart_products
  CROSS JOIN requested_product
  UNION ALL
  SELECT requested_product AS source_product, cart_products AS target_product
  FROM requested_product
  CROSS JOIN cart_products
),
rule_checks AS (
  SELECT
    (pairings.source_product).id AS source_product_id,
    (pairings.source_product).name AS source_product_name,
    (pairings.target_product).id AS target_product_id,
    (pairings.target_product).name AS target_product_name,
    rules.message,
    rules.rule_kind,
    CASE rules.rule_kind
      WHEN 'same_value' THEN
        COALESCE(to_jsonb(pairings.source_product)->>rules.source_attribute, '') =
        COALESCE(to_jsonb(pairings.target_product)->>rules.target_attribute, '')
      WHEN 'numeric_gte' THEN
        NULLIF(to_jsonb(pairings.target_product)->>rules.target_attribute, '')::numeric >=
        NULLIF(to_jsonb(pairings.source_product)->>rules.source_attribute, '')::numeric
      WHEN 'numeric_lte' THEN
        NULLIF(to_jsonb(pairings.target_product)->>rules.target_attribute, '')::numeric <=
        NULLIF(to_jsonb(pairings.source_product)->>rules.source_attribute, '')::numeric
      WHEN 'allowed_pair' THEN
        COALESCE(to_jsonb(pairings.source_product)->>rules.source_attribute, '') = rules.required_value
      WHEN 'forbidden_pair' THEN
        COALESCE(to_jsonb(pairings.source_product)->>rules.source_attribute, '') <> rules.required_value
      ELSE true
    END AS passes
  FROM pairings
  JOIN compatibility_rules rules
    ON rules.source_component_type = (pairings.source_product).component_type
   AND rules.target_component_type = (pairings.target_product).component_type
   AND rules.is_active
  WHERE rules.rule_kind <> 'sum_lte'
),
aggregate_rule_checks AS (
  SELECT
    NULL::uuid AS source_product_id,
    'cart'::text AS source_product_name,
    (SELECT id FROM requested_product) AS target_product_id,
    (SELECT name FROM requested_product) AS target_product_name,
    rules.message,
    rules.rule_kind,
    SUM(COALESCE(NULLIF(to_jsonb(product_scope)->>rules.source_attribute, '')::numeric, 0))
      <= rules.max_total AS passes
  FROM compatibility_rules rules
  CROSS JOIN product_scope
  WHERE rules.rule_kind = 'sum_lte'
    AND rules.is_active
    AND rules.target_component_type = 'cart'
  GROUP BY rules.id
),
requested_product_checks AS (
  SELECT
    NULL::uuid AS source_product_id,
    'catalog'::text AS source_product_name,
    $2::uuid AS target_product_id,
    NULL::text AS target_product_name,
    'Requested product does not exist.'::text AS message,
    'exists'::text AS rule_kind,
    false AS passes
  WHERE NOT EXISTS (SELECT 1 FROM requested_product)
),
violations AS (
  SELECT * FROM rule_checks WHERE NOT passes
  UNION ALL
  SELECT * FROM aggregate_rule_checks WHERE NOT passes
  UNION ALL
  SELECT * FROM requested_product_checks WHERE NOT passes
)
SELECT
  NOT EXISTS (SELECT 1 FROM violations) AS compatible,
  COALESCE(jsonb_agg(to_jsonb(violations)), '[]'::jsonb) AS violations
FROM violations;
`;

export async function validateProductCompatibility(cartProductIds, requestedProductId) {
  return withClient(async (client) => {
    const { rows } = await client.query(compatibilityValidationSql, [
      cartProductIds,
      requestedProductId
    ]);

    return rows[0] ?? { compatible: true, violations: [] };
  });
}
