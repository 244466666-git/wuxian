#!/usr/bin/env bash
# 生成带 ad-hoc 签名的 macOS 通用安装包（dmg + zip）。
# 用法（必须在 macOS 上，先执行 pnpm package:mac:dir，且该步骤设置 CSC_IDENTITY_AUTO_DISCOVERY=false）：
#   CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir
#   bash scripts/package-mac-adhoc.sh
set -euo pipefail

cd "$(dirname "$0")/.."

APP="$(find dist -maxdepth 2 -type d -name '*.app' | head -n 1)"
if [[ -z "${APP}" ]]; then
  echo "未找到 .app，请先执行 pnpm package:mac:dir" >&2
  exit 1
fi

VERSION="$(node -p "require('./package.json').version")"
OUT_DIR="dist/artifacts"
mkdir -p "${OUT_DIR}"

echo "Ad-hoc 签名：${APP}"
xattr -cr "${APP}" || true
codesign --force --deep --sign - "${APP}"
codesign --verify --deep --strict --verbose=2 "${APP}"

ZIP="${OUT_DIR}/Wuxian-${VERSION}-mac-universal.zip"
DMG="${OUT_DIR}/Wuxian-${VERSION}-mac-universal.dmg"
rm -f "${ZIP}" "${DMG}"

ditto -c -k --sequesterRsrc --keepParent "${APP}" "${ZIP}"
hdiutil create -volname "无限 ${VERSION}" -srcfolder "${APP}" -ov -format UDZO "${DMG}"

echo "已生成："
ls -lh "${ZIP}" "${DMG}"
