#!/usr/bin/env bash
# Menyinkronkan CLAUDE.md (root) dan docs/ antara repo BE dan repo FE.
#
# Cara kerja: file `docs/.sync-state` menyimpan hash terakhir yang sama di kedua repo.
#   - hanya BE yang berubah dari hash itu -> salin BE -> FE
#   - hanya FE yang berubah               -> salin FE -> BE
#   - keduanya berubah (konflik)          -> dilewati, dilaporkan, exit 1
# Skrip ini TIDAK melakukan commit atau push; periksa `git diff` di tiap repo lalu commit sendiri.
#
# Pakai:
#   scripts/sync-docs.sh [--dry-run] [--prefer be|fe] [--fe-path <dir>]
#     --dry-run   hanya tampilkan rencana
#     --prefer    menyelesaikan konflik / run pertama (tanpa state) dengan memenangkan satu sisi
#     --fe-path   lokasi repo FE (default: $FE_REPO atau ../manufacturing-fe dari repo BE)
set -euo pipefail

BE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FE="${FE_REPO:-$BE/../manufacturing-fe}"
DRY=0
PREFER=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --prefer) PREFER="${2:-}"; shift ;;
    --fe-path) FE="${2:-}"; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "Opsi tidak dikenal: $1" >&2; exit 2 ;;
  esac
  shift
done
case "$PREFER" in ""|be|fe) ;; *) echo "--prefer harus 'be' atau 'fe'" >&2; exit 2 ;; esac
[ -d "$FE/docs" ] || { echo "Repo FE tidak ditemukan di: $FE (pakai --fe-path)" >&2; exit 2; }
FE="$(cd "$FE" && pwd)"

STATE_REL="docs/.sync-state"
hash() { [ -f "$1" ] && shasum -a 256 "$1" | cut -d' ' -f1 || echo "-"; }
base_of() { [ -f "$BE/$STATE_REL" ] && awk -v f="$1" '$2==f{print $1}' "$BE/$STATE_REL" || true; }

# Daftar file: gabungan kedua sisi (tanpa file state itu sendiri).
FILES="$( { (cd "$BE" && ls CLAUDE.md docs/* 2>/dev/null); (cd "$FE" && ls CLAUDE.md docs/* 2>/dev/null); } | grep -v '^docs/\.sync-state$' | sort -u )"

conflicts=0
newstate=""
copy() { # src dst
  if [ "$DRY" -eq 0 ]; then mkdir -p "$(dirname "$2")"; cp -f "$1" "$2"; fi
}

for f in $FILES; do
  hb="$(hash "$BE/$f")"; hf="$(hash "$FE/$f")"; h0="$(base_of "$f")"
  action=""
  if [ "$hb" = "$hf" ]; then action="sama"
  elif [ -z "$h0" ] && [ "$hf" = "-" ]; then action="be->fe"   # file baru di BE
  elif [ -z "$h0" ] && [ "$hb" = "-" ]; then action="fe->be"   # file baru di FE
  elif [ -z "$h0" ] || { [ "$h0" != "$hb" ] && [ "$h0" != "$hf" ]; }; then
    case "$PREFER" in
      be) action="be->fe" ;;
      fe) action="fe->be" ;;
      *)  action="KONFLIK" ;;
    esac
  elif [ "$h0" = "$hf" ]; then action="be->fe"
  else action="fe->be"
  fi

  case "$action" in
    sama) printf '  =  %s\n' "$f" ;;
    "be->fe")
      if [ "$hb" = "-" ]; then printf '  -> hapus di FE   %s\n' "$f"; [ "$DRY" -eq 1 ] || rm -f "$FE/$f"
      else printf '  -> BE ke FE      %s\n' "$f"; copy "$BE/$f" "$FE/$f"; fi ;;
    "fe->be")
      if [ "$hf" = "-" ]; then printf '  <- hapus di BE   %s\n' "$f"; [ "$DRY" -eq 1 ] || rm -f "$BE/$f"
      else printf '  <- FE ke BE      %s\n' "$f"; copy "$FE/$f" "$BE/$f"; fi ;;
    "KONFLIK")
      printf '  !! KONFLIK       %s (kedua sisi berbeda; pilih dengan --prefer be|fe)\n' "$f"
      conflicts=$((conflicts+1)) ;;
  esac

  if [ "$action" = "KONFLIK" ]; then
    [ -n "$h0" ] && newstate="$newstate$h0  $f"$'\n'
  else
    cur="$([ "$action" = "fe->be" ] && hash "$FE/$f" || hash "$BE/$f")"
    [ "$cur" != "-" ] && newstate="$newstate$cur  $f"$'\n'
  fi
done

if [ "$DRY" -eq 0 ]; then
  printf '%s' "$newstate" > "$BE/$STATE_REL"
  cp "$BE/$STATE_REL" "$FE/$STATE_REL"
fi

echo
if [ "$conflicts" -gt 0 ]; then echo "$conflicts konflik belum diselesaikan." >&2; exit 1; fi
[ "$DRY" -eq 1 ] && echo "Dry-run: tidak ada file yang diubah." || echo "Selesai. Periksa 'git diff' di kedua repo, lalu commit/push sendiri."
