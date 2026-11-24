# Canon schema v1 (`canon-kit/canon@1`)

```jsonc
{
  "schema": "canon-kit/canon@1",
  "id": "string", "title": "string", "version": "string",
  "fictional": true,                       // required in practice for samples (warning if absent)
  "license": "CC0-1.0",
  "tags": { "character_prefix": "@", "location_prefix": "#" },
  "entities": {
    "characters": { "<id>": Entity },      // id: ^[a-z][a-z0-9_]{1,63}$, unique across kinds
    "locations":  { "<id>": Entity },
    "items":      { "<id>": Entity }       // optional
  },
  "rules": [ Rule ]                        // ≤ 500
}
Entity = { "display_name": string, "aliases"?: string[], "pronouns"?: string[],
           "attributes"?: {string: string}, "status"?: "active"|"deceased", "notes"?: string }
```

Every rule has `id`, `type`, `severity` (`high|medium|low`), `message`, optional `fix`.

| type | fields | fires when (within one clause) |
|---|---|---|
| `side_lock` | `subject` (entity id or phrase), `bearer?`, `side`, `body_parts[]` | subject present and `<opposite side> [≤2 words] <body part>` |
| `attribute_lock` | `entity`, `noun`, `allowed[]`, `vocabulary[]` | exactly one locked character in scope (explicit or carried pronoun) and `<vocab value> <noun>` not in `allowed` |
| `exclusive_trait` | `owner`, `phrases[]` | phrase present, a character subject in scope, owner not among them |
| `forbidden_term` | `terms[]?`, `patterns[]?` (screened regex), `unless[]?` | any term/pattern matches and no `unless` phrase in the clause |
| `location_lock` | `entity`, `allowed_locations[]` | entity in scope and only non-allowed locations mentioned |
| `status_lock` | `entity` (deceased), `framing[]` | entity named, no framing phrase in clause, no scene header like `Flashback:` |
| built-in | — | `@tag` / `#tag` that resolves to no character / location (hex colours and emails ignored) |

Validation rejects: wrong schema id, bad ids, duplicate ids, alias collisions across entities, unknown rule types, dangling references, `allowed ⊄ vocabulary`, unsafe or non-compiling regex. `status_lock` on a non-deceased entity is a warning.

Hash: `sha256:` + hex of canonical JSON (sorted keys, NFC strings, no whitespace, `undefined` dropped).
