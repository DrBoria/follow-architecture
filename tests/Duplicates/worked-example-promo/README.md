# worked-example-promo (Duplicates)

Проработанный пример `fa-workflow.md` §3–5: `PromoBox.tsx`, `PromoPanel.tsx`,
`PromoTag.tsx`, `packages/styles/themes/promo.ts` (файлы байт-в-байт из
фикстуры примера).

## Политика листа

FA не сравнивает пары: у него нет ни признака, ни веса, ни порога. Политика
листа — его собственный `architecture.yaml` рядом с листом: копия корневого
`architecture.yaml` (корневой файл не тронут), ограниченная правилами, которые
разбирает пример.

- §5.3 называет четыре правила примера: `proper-values`, `no-tailwind`,
  `one-responsibility`, `proper-documentation`.
- В YAML листа оставлено ещё `proper-naming`: провайдеров темы для `resolution`
  объявляет правило своим `when` — `when: { entity: { theme: … } }`
  (`fa-workflow.md`, стадия 4: «Правило называет провайдеров:
  `when: { entity: { theme: … } }`»; то же в комментарии корневого YAML
  «PROVIDERS»). Без этого правила `resolution` не считается вовсе
  (`packages/follow-architecture/filter/classify.ts`, `withResolution`: пустой
  список провайдеров — запись не меняется), и ветка (b) `proper-values` не
  срабатывает. На этих четырёх файлах `proper-naming` вердиктов не даёт.
- Конфиг листа (`eslint.config.cjs`) задаёт `architecturePath:
  "architecture.yaml"`; дефолтная политика продукта (`config/schema.ts`) не
  меняется.

## Ожидание

- Десять строк §5.3 (вердикты разобранных правил): `proper-values` (d) ×4 по
  `PromoBox`, `no-tailwind` (a) по `PromoPanel`, `proper-values` (b), (d), (e)
  по `PromoTag`, `one-responsibility` (a) по `PromoBox.tsx` и `PromoTag.tsx`.
- Пять строк `proper-documentation` (a) по `PromoBox` — §5.3: «остальные
  правила на тех же записях (`proper-documentation` — пять блоков без
  комментария …) дают свои строки»; §5.4, строка `PromoBox`:
  «`proper-documentation` ×5». У `PromoTag` блок `Label` имеет комментарий над
  ним (§5.4: у `PromoTag` `proper-documentation` не срабатывает), поэтому
  шестой строки нет.

Форма `expected.json` для FA — строка
`{ path, line, rule, branch, what, severity }`.

