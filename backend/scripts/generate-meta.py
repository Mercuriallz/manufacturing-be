#!/usr/bin/env python3
"""Hasilkan src/common/authz/model-tables.ts dan src/common/enums/db-enums.ts dari schema.prisma + migrasi CHECK.
Jalankan ulang setelah mengubah schema.prisma atau daftar CHECK: python3 scripts/generate-meta.py"""
import re, glob, os
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
schema = open(f"{root}/prisma/schema.prisma").read()
models = re.findall(r'^model (\w+) \{(.*?)^\}', schema, re.S | re.M)
rows = []
for name, body in models:
    m = re.search(r'@@map\("(\w+)"\)', body)
    rows.append((name, m.group(1)))
out = ["// GENERATED oleh scripts/generate-meta.py: jangan edit manual.", "export const MODEL_TABLES: Record<string, string> = {"]
out += [f"  {n}: '{t}'," for n, t in rows] + ["};", ""]
open(f"{root}/src/common/authz/model-tables.ts", "w").write("\n".join(out))

pas = lambda s: "".join(x.capitalize() for x in s.split("_"))
enums = {}  # (tabel, kolom) -> nilai; migrasi yang lebih baru menimpa yang lama
for f in sorted(glob.glob(f"{root}/prisma/migrations/*/migration.sql")):
    for t, c, vals in re.findall(r'ADD CONSTRAINT "ck_(\w+?)_(\w+)" CHECK \("\w+" IS NULL OR "\w+" IN \((.*?)\)\)', open(f).read()):
        pass
    for m in re.finditer(r'ALTER TABLE "(\w+)" ADD CONSTRAINT "ck_\1_(\w+)" CHECK \("\2" IS NULL OR "\2" IN \((.*?)\)\);', open(f).read()):
        enums[(m.group(1), m.group(2))] = re.findall(r"'([^']*)'", m.group(3))
o = ["// GENERATED oleh scripts/generate-meta.py dari CHECK constraint di migrasi: jangan edit manual.",
     "// Nilai status/enum disimpan sebagai text di DB; daftar ini sumber kebenaran untuk Zod/OpenAPI.", ""]
for (t, c), v in enums.items():
    n = pas(t) + pas(c)
    o.append(f"export const {n} = [{', '.join(repr(x) for x in v)}] as const;")
    o.append(f"export type {n} = (typeof {n})[number];")
    o.append("")
open(f"{root}/src/common/enums/db-enums.ts", "w").write("\n".join(o).replace('"', "'"))
print(len(rows), "models,", len(enums), "enums")
