# Frontend — Manufacturing Commercial & Operations Monitoring System

Next.js (App Router) + shadcn/ui + Orval. **Proyek Next.js belum dibuat**; folder ini baru berisi konteks. Konteks lengkap ada di [`CLAUDE.md`](./CLAUDE.md), [`../CLAUDE.md`](../CLAUDE.md), dan [`../docs/FE-NextJS-Technical-Spec.md`](../docs/FE-NextJS-Technical-Spec.md) (checklist status di §18).

## Kontrak dengan backend

Satu-satunya kontrak adalah OpenAPI. Backend menulis `../backend/openapi/openapi.json`, lalu frontend men-generate client dengan Orval (`npm run api:generate`). Jangan menduplikasi aturan bisnis di UI.

## Langkah pertama

1. Buat proyek Next.js di folder ini (spec §4, §18).
2. Pasang stack di spec §2 (Tailwind, shadcn/ui, TanStack Query, Orval, dst.).
3. Tunggu backend punya `openapi:export` (BE spec §20, L4) sebelum men-generate client.
