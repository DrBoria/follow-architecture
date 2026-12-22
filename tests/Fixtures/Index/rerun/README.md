# Index/rerun

Source: the FA sheet `Duplicates/worked-example-promo` — its
`architecture.yaml`, its `eslint.config.cjs` and the fixture
`packages/components/molecules/PromoPanel/PromoPanel.tsx`, copied byte for
byte. The `no-tailwind` rule matches the Tailwind utilities of `PromoPanel`
(branch `a`).

What this sheet proves: the sheet is linted twice in the SAME working folder on
the second pass (the runner's `rerun` hook); the second pass reports exactly the
same findings as the first — the first pass wrote the index, the second reuses
it (`CACHE_HIT`).

Document line: §1.4 step 3 (`CACHE_HIT`), §3.2 (`planNamespaceInvalidation`).
