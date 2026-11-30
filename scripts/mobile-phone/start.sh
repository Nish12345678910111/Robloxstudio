#!/usr/bin/env bash
# =============================================================================
#  NishCloudPhone - Android 11/15 x86_64 + Android 15 ARM64 cloud phones.
#  scrcpy renders only the Android display into Xvfb; official noVNC serves
#  that clean screen and forwards keyboard/clipboard input to the phone.
#  The password-gated noVNC proxy + tunnel + Url/Password go live FIRST.
# =============================================================================
set -euo pipefail

SESSION_MINUTES="${SESSION_MINUTES:-300}"
RAM_MB="${RAM_MB:-8192}"
CPU_CORES="${CPU_CORES:-4}"
DISK_GB="${DISK_GB:-32}"
case "$RAM_MB" in 4096|8192|12288) ;; *) echo "Unsupported RAM_MB: $RAM_MB" >&2; exit 2 ;; esac
case "$CPU_CORES" in 2|4) ;; *) echo "Unsupported CPU_CORES: $CPU_CORES" >&2; exit 2 ;; esac
case "$DISK_GB" in 16|32) ;; *) echo "Unsupported DISK_GB: $DISK_GB" >&2; exit 2 ;; esac
EDITION="${EDITION:-android11}"
case "$EDITION" in
  android11) ANDROID_API_LEVEL=30; ANDROID_VERSION=11; ANDROID_ABI=x86_64 ;;
  android15) ANDROID_API_LEVEL=35; ANDROID_VERSION=15; ANDROID_ABI=x86_64 ;;
  android15-arm64) ANDROID_API_LEVEL=35; ANDROID_VERSION=15; ANDROID_ABI=arm64-v8a ;;
  *) echo "Unsupported Android edition: $EDITION" >&2; exit 2 ;;
esac
echo ">>> Android $ANDROID_VERSION compatibility profile: $EDITION ($ANDROID_ABI)"
CVD_BUILD="aosp-android-latest-release/aosp_cf_arm64_only_phone-userdebug"
if [ "$EDITION" = "android15-arm64" ]; then
  PHONE_SYSTEM_IMAGE="Cuttlefish $CVD_BUILD"
else
  PHONE_SYSTEM_IMAGE="system-images;android-${ANDROID_API_LEVEL};google_apis;${ANDROID_ABI}"
fi
export PHONE_PROFILE_EDITION="$EDITION" PHONE_PROFILE_API="$ANDROID_API_LEVEL"
export PHONE_PROFILE_ABI="$ANDROID_ABI" PHONE_PROFILE_HOST_ARCH="$(uname -m)"
export PHONE_PROFILE_IMAGE="$PHONE_SYSTEM_IMAGE"
if [ "$EDITION" = "android15-arm64" ]; then
  HOST_ARCH="$(uname -m)"
  case "$HOST_ARCH" in
    aarch64|arm64) ;;
    *) echo "Android 15 ARM64 Cuttlefish requires an ARM64 host; found $HOST_ARCH." >&2; exit 2 ;;
  esac
  echo "ARM64 host detected; KVM is optional. QEMU TCG will be used when unavailable."
fi
WORKDIR_PHONE="${WORKDIR_PHONE:-$PWD/.phone-vm}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$WORKDIR_PHONE"
WORKDIR_PHONE="$(cd "$WORKDIR_PHONE" && pwd)"
SCREEN_READY_FILE="$WORKDIR_PHONE/screen-ready"
if [ "${PHASE:-}" = "1" ] || [ "${PHASE:-}" = "2" ]; then
  rm -f "$SCREEN_READY_FILE"
fi
cd "$WORKDIR_PHONE"
# Resolve the SDK location NOW so both the viewer and Cuttlefish can use
# Android's platform-tools adb. ARM64 runners already have the SDK installed;
# do not mkdir/chown the runner-managed SDK path.
SDK_EARLY="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/usr/local/lib/android/sdk}}"
if [ "$EDITION" != "android15-arm64" ]; then mkdir -p "$SDK_EARLY"; fi
export PATH="$SDK_EARLY/platform-tools:$SDK_EARLY/emulator:$SDK_EARLY/cmdline-tools/latest/bin:$PATH"
CVD_MODE=0
CVD_DIR="$WORKDIR_PHONE/cuttlefish"
CVD_LOG="$WORKDIR_PHONE/cuttlefish.log"
CVD_GROUP=""
if [ "$EDITION" = "android15-arm64" ]; then
  CVD_MODE=1
  mkdir -p "$CVD_DIR"
  RUN_IDENTITY="${GITHUB_RUN_ID:-${PHONE_ID:-$(date +%s)-$$}}"
  CVD_GROUP="nishcloudphone$(printf %s "$RUN_IDENTITY" | sha256sum | cut -c1-12)"
  export PATH="$CVD_DIR/host/usr/bin:$PATH"
fi
# Viewer password (name kept for compatibility with the workflow env).
# Workflow steps share no env, so phase 1 persists it in the runner workspace
# for phase 2; it is never printed, uploaded, or committed.
PW_FILE="$WORKDIR_PHONE/.pw"
if [ -z "${VNC_PASSWORD:-}" ] && [ -f "$PW_FILE" ]; then
  VNC_PASSWORD="$(cat "$PW_FILE")"
fi
if [ -z "${VNC_PASSWORD:-}" ]; then
  VNC_PASSWORD="$(openssl rand -hex 4)"
fi
printf %s "$VNC_PASSWORD" > "$PW_FILE"
export VNC_PASSWORD
SERIAL="emulator-5554"
if [ "$CVD_MODE" = "1" ]; then SERIAL="localhost:6520"; fi
NOVNC_PACKAGES=(xvfb x11vnc novnc websockify scrcpy libxcb-xinerama0 libxcb-cursor0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libgl1 libegl1 libpulse0 xdotool)
NOVNC_INSTALL_LOG="$WORKDIR_PHONE/novnc-install.log"
NOVNC_INSTALL_PID="$WORKDIR_PHONE/novnc-install.pid"
NOVNC_INSTALL_STATUS="$WORKDIR_PHONE/novnc-install.status"
novnc_ready() {
  command -v Xvfb >/dev/null 2>&1 && command -v x11vnc >/dev/null 2>&1 \
    && command -v websockify >/dev/null 2>&1 && command -v scrcpy >/dev/null 2>&1 \
    && [ -f /usr/share/novnc/vnc.html ] && [ -f /usr/share/novnc/vnc_lite.html ]
}
apt_get() {
  # GitHub's Ubuntu image may be running apt-daily/unattended-upgrades when a
  # job starts. Wait for dpkg's lock instead of failing or racing a second apt.
  sudo -n apt-get -o DPkg::Lock::Timeout=180 -o Acquire::Retries=3 \
    -o Acquire::Languages=none "$@"
}
install_novnc_stack() {
  if novnc_ready; then return 0; fi
  local attempt="$WORKDIR_PHONE/novnc-install-attempt.log"
  : > "$attempt"
  if apt_get install -y -qq --no-install-recommends "${NOVNC_PACKAGES[@]}" > "$attempt" 2>&1; then
    cat "$attempt" >> "$NOVNC_INSTALL_LOG"
    return 0
  fi
  cat "$attempt" >> "$NOVNC_INSTALL_LOG"
  # Runner images normally include usable package indexes. Update only if the
  # requested packages are absent from those indexes, not on every cold start.
  if ! grep -Eqi 'Unable to locate package|has no installation candidate' "$attempt"; then
    return 1
  fi
  echo "Package indexes are missing the noVNC packages; refreshing once." >> "$NOVNC_INSTALL_LOG"
  apt_get update -qq >> "$NOVNC_INSTALL_LOG" 2>&1 || return 1
  : > "$attempt"
  if apt_get install -y -qq --no-install-recommends "${NOVNC_PACKAGES[@]}" > "$attempt" 2>&1; then
    cat "$attempt" >> "$NOVNC_INSTALL_LOG"
    return 0
  fi
  cat "$attempt" >> "$NOVNC_INSTALL_LOG"
  return 1
}
wait_for_novnc_install() {
  local max_seconds="$1" second install_pid=""
  [ -f "$NOVNC_INSTALL_PID" ] && install_pid="$(cat "$NOVNC_INSTALL_PID")"
  for ((second=0; second<max_seconds; second++)); do
    [ -f "$NOVNC_INSTALL_STATUS" ] && return 0
    if [ -n "$install_pid" ] && ! kill -0 "$install_pid" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
# Install the required screen stack in the background during phase 1 so it
# overlaps with SDK/cache preparation. Write a completion marker from the
# background process: checking kill -0 alone can mistake a zombie shell for a
# running installer and start a second apt-get against the same dpkg lock.
if [ "${PHASE:-}" = "1" ] && ! novnc_ready; then
  : > "$NOVNC_INSTALL_LOG"
  rm -f "$NOVNC_INSTALL_STATUS" "$NOVNC_INSTALL_PID"
  (
    result=0
    install_novnc_stack || result=$?
    printf '%s\n' "$result" > "$NOVNC_INSTALL_STATUS.tmp"
    mv "$NOVNC_INSTALL_STATUS.tmp" "$NOVNC_INSTALL_STATUS"
    exit "$result"
  ) >/dev/null 2>&1 &
  echo $! > "$NOVNC_INSTALL_PID"
fi

# ------------------------------------------------------ live FIRST ----------
# Password-gated noVNC proxy + tunnel + saved credentials BEFORE SDK work.
# The viewer stays on its startup page until the scrcpy display is ready.
LIVE_ALREADY=0
TUNNEL_URL=""
if [ "${PHASE:-}" = "2" ] && [ -f viewer.pid ] && kill -0 "$(cat viewer.pid)" 2>/dev/null \
   && [ -f cloudflared-viewer.pid ] && kill -0 "$(cat cloudflared-viewer.pid)" 2>/dev/null; then
  LIVE_ALREADY=1  # phase 1 already brought the screen service up
  VIEWER_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared-viewer.log | head -n1 || true)"
fi
if [ "$LIVE_ALREADY" = "0" ]; then
  PHONE_PASSWORD="$VNC_PASSWORD" VIEWER_PORT=8081 ADB_SERIAL="$SERIAL" \
    PHONE_SCREEN_READY_FILE="$SCREEN_READY_FILE" \
    python3 "$REPO_ROOT/scripts/mobile-phone/viewer.py" > viewer.log 2>&1 &
echo $! > viewer.pid
sleep 2
: > cloudflared-viewer.log
cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:8081" > cloudflared-viewer.log 2>&1 &
echo $! > cloudflared-viewer.pid
VIEWER_URL=""
for _ in $(seq 1 45); do
  VIEWER_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared-viewer.log | head -n1 || true)"
  [ -n "$VIEWER_URL" ] && break; sleep 2
done
if [ -n "${AIVEN_DATABASE_URL:-}" ] && [ -n "${PHONE_ID:-}" ]; then
  VIEWER_URL="$VIEWER_URL" TUNNEL_URL="$TUNNEL_URL" PHONE_PASSWORD="$VNC_PASSWORD" PHONE_ID="$PHONE_ID" \
    python3 "$REPO_ROOT/scripts/mobile-phone/save_phone.py" >/dev/null 2>&1 || true
fi
fi
# Phase 1 may have started the viewer before the database was reachable.
# Retry once during phase 2, still before the keep-alive polling step begins.
if [ "$LIVE_ALREADY" = "1" ] && [ -n "${AIVEN_DATABASE_URL:-}" ] && [ -n "${PHONE_ID:-}" ]; then
  VIEWER_URL="$VIEWER_URL" TUNNEL_URL="$TUNNEL_URL" PHONE_PASSWORD="$VNC_PASSWORD" PHONE_ID="$PHONE_ID" \
    python3 "$REPO_ROOT/scripts/mobile-phone/save_phone.py" >/dev/null 2>&1 || true
fi
if [ "$LIVE_ALREADY" = "0" ]; then (
  while true; do
    sleep 20
    if [ -f viewer.pid ] && ! kill -0 "$(cat viewer.pid)" 2>/dev/null; then
      PHONE_PASSWORD="$VNC_PASSWORD" VIEWER_PORT=8081 ADB_SERIAL="$SERIAL" \
        PHONE_SCREEN_READY_FILE="$SCREEN_READY_FILE" \
        python3 "$REPO_ROOT/scripts/mobile-phone/viewer.py" >> viewer.log 2>&1 &
      echo $! > viewer.pid
      echo "viewer restarted" >> supervisor.log
    fi
    if [ -f cloudflared-viewer.pid ] && ! kill -0 "$(cat cloudflared-viewer.pid)" 2>/dev/null; then
      : > cloudflared-viewer.log
      cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:8081" > cloudflared-viewer.log 2>&1 &
      echo $! > cloudflared-viewer.pid
      NEW_URL=""
      for _ in $(seq 1 45); do
        NEW_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared-viewer.log | head -n1 || true)"
        [ -n "$NEW_URL" ] && break; sleep 2
      done
      echo "tunnel restarted: $NEW_URL" >> supervisor.log
      if [ -n "$NEW_URL" ] && [ -n "${AIVEN_DATABASE_URL:-}" ] && [ -n "${PHONE_ID:-}" ]; then
        VIEWER_URL="$NEW_URL" PHONE_PASSWORD="$VNC_PASSWORD" PHONE_ID="$PHONE_ID" \
          python3 "$REPO_ROOT/scripts/mobile-phone/save_phone.py" >/dev/null 2>&1 || true
      fi
    fi
  done
) > supervisor.log 2>&1 &
echo $! > supervisor.pid
fi
echo "Cloud phone created."
if [ "${PHASE:-}" = "1" ]; then echo "Screen service live."; exit 0; fi

# ------------------------------------------------------ Android runtime setup ------
echo ">>> Starting Android $ANDROID_VERSION phone..."
if [ "$CVD_MODE" = "1" ]; then
  : > "$CVD_LOG"
  if ! dpkg-query -W -f='${Status}' cuttlefish-base 2>/dev/null | grep -q 'install ok installed'; then
    sudo curl -fsSL --retry 5 https://us-apt.pkg.dev/doc/repo-signing-key.gpg \
      -o /etc/apt/trusted.gpg.d/artifact-registry.asc
    sudo chmod a+r /etc/apt/trusted.gpg.d/artifact-registry.asc
    echo "deb https://us-apt.pkg.dev/projects/android-cuttlefish-artifacts android-cuttlefish main" \
      | sudo tee /etc/apt/sources.list.d/cuttlefish.list >/dev/null
    apt_get update -qq >>"$CVD_LOG" 2>&1 \
      || { tail -n 100 "$CVD_LOG" >&2; exit 1; }
    apt_get install -y -qq cuttlefish-base cuttlefish-user >>"$CVD_LOG" 2>&1 \
      || { tail -n 100 "$CVD_LOG" >&2; exit 1; }
  fi
  # The cvd CLI now validates host setup before create. This command applies
  # missing group membership fixes (with sudo) on ephemeral GitHub runners.
  echo ">>> Configuring Cuttlefish host requirements..."
  cvd setup >>"$CVD_LOG" 2>&1 \
    || { tail -n 100 "$CVD_LOG" >&2; exit 1; }
  for group in kvm cvdnetwork render; do
    if getent group "$group" >/dev/null 2>&1; then
      sudo usermod -aG "$group" "$USER" || true
    fi
  done
  # cvd fetch writes its images and fetcher_config.json into CVD_DIR.
  # adb is an Android SDK platform-tool, not guaranteed to be bundled inside
  # the fetched Cuttlefish host package. Resolve it independently so a missing
  # adb binary never causes a valid multi-GB image download to be repeated.
  if [ ! -s "$CVD_DIR/fetcher_config.json" ]; then
    echo "Cuttlefish fetch manifest is missing; fetching the Android build..."
    rm -rf "$CVD_DIR"
    mkdir -p "$CVD_DIR"
    cvd fetch --default_build="$CVD_BUILD" --target_directory="$CVD_DIR" \
      >>"$CVD_LOG" 2>&1 \
      || { tail -n 100 "$CVD_LOG" >&2; exit 1; }
  fi
  if [ ! -s "$CVD_DIR/fetcher_config.json" ]; then
    echo "Cuttlefish fetch reported success but did not create fetcher_config.json." >&2
    find "$CVD_DIR" -maxdepth 2 -type f -printf '%P\\n' 2>/dev/null | head -n 80 >&2 || true
    tail -n 80 "$CVD_LOG" >&2 || true
    exit 1
  fi
  CVD_ADB="$(command -v adb || true)"
  if [ -z "$CVD_ADB" ]; then
    CVD_ADB="$(find "$CVD_DIR" -type f -name adb -perm /111 -print -quit 2>/dev/null || true)"
  fi
  if [ -z "$CVD_ADB" ] && [ -x "$SDK_EARLY/platform-tools/adb" ]; then
    CVD_ADB="$SDK_EARLY/platform-tools/adb"
  fi
  # Last-resort platform-tools install: keep it under .phone-vm/sdk so the
  # existing Android runtime cache preserves it across cloud-phone sessions.
  if [ -z "$CVD_ADB" ]; then
    mkdir -p "$WORKDIR_PHONE/sdk"
    ADB_ZIP="$WORKDIR_PHONE/sdk/platform-tools-latest-linux.zip"
    echo "adb is not preinstalled; downloading Google's official platform-tools..."
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 \
      -o "$ADB_ZIP" https://dl.google.com/android/repository/platform-tools-latest-linux.zip \
      || { echo "Could not download Android platform-tools." >&2; exit 1; }
    unzip -q -o "$ADB_ZIP" -d "$WORKDIR_PHONE/sdk"
    CVD_ADB="$WORKDIR_PHONE/sdk/platform-tools/adb"
  fi
  if [ -z "$CVD_ADB" ] || [ ! -x "$CVD_ADB" ]; then
    echo "Android adb was not found in PATH, the SDK platform-tools directory, the fetched Cuttlefish files, or the fallback platform-tools install." >&2
    echo "SDK platform-tools: $SDK_EARLY/platform-tools" >&2
    echo "Cuttlefish manifest present: $([ -s "$CVD_DIR/fetcher_config.json" ] && echo yes || echo no)" >&2
    find "$CVD_DIR" -maxdepth 3 -type f -name adb -print >&2 2>/dev/null || true
    tail -n 80 "$CVD_LOG" >&2 || true
    exit 1
  fi
  export PATH="$(dirname "$CVD_ADB"):$CVD_DIR/host/usr/bin:$PATH"
  command -v adb >/dev/null 2>&1 || {
    echo "Resolved adb binary is not executable from PATH: $CVD_ADB" >&2
    exit 1
  }
  # Use Cuttlefish QEMU rather than the KVM-only crosvm path. QEMU falls back
  # to TCG when /dev/kvm is unavailable, keeping the guest architecture ARM64.
  QEMU_REAL="$(find "$CVD_DIR" -type f -name qemu-system-aarch64 -perm /111 -print -quit 2>/dev/null || true)"
  if [ -z "$QEMU_REAL" ] && [ -x /usr/bin/qemu-system-aarch64 ]; then QEMU_REAL=/usr/bin/qemu-system-aarch64; fi
  if [ -z "$QEMU_REAL" ]; then
    echo "Cuttlefish ARM64 QEMU binary was not found; cannot start without KVM." >&2
    find "$CVD_DIR/host" -maxdepth 7 -iname "*qemu*" -print 2>/dev/null | head -n 40 >&2 || true
    exit 1
  fi
  QEMU_WRAPPER_DIR="$WORKDIR_PHONE/qemu-tcg-wrapper"
  mkdir -p "$QEMU_WRAPPER_DIR"
  cat > "$QEMU_WRAPPER_DIR/qemu-system-aarch64" <<'WRAPPER'
#!/usr/bin/env bash
set -euo pipefail
REAL_QEMU="${NISH_CVD_REAL_QEMU:?}"
args=()
skip_next=0
for arg in "$@"; do
  if [ "$skip_next" = "1" ]; then
    if [ "$arg" = "kvm" ]; then args+=("tcg,thread=multi"); else args+=("$arg"); fi
    skip_next=0
    continue
  elif [ "$skip_next" = "2" ]; then
    if [ "$arg" = "host" ]; then args+=("max"); else args+=("$arg"); fi
    skip_next=0
    continue
  fi
  case "$arg" in
    -enable-kvm) continue ;;
    -accel) args+=("$arg"); skip_next=1; continue ;;
    -cpu) args+=("$arg"); skip_next=2; continue ;;
    -cpu=host) args+=("-cpu=max"); continue ;;
  esac
  arg="${arg//accel=kvm/accel=tcg,thread=multi}"
  arg="${arg//-cpu host/-cpu max}"
  args+=("$arg")
done
exec "$REAL_QEMU" "${args[@]}"
WRAPPER
  chmod +x "$QEMU_WRAPPER_DIR/qemu-system-aarch64"
  export NISH_CVD_REAL_QEMU="$QEMU_REAL"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "runtime_cache_ready=true" >> "$GITHUB_OUTPUT"; fi
else
  # Keep the Android SDK inside the workspace. GitHub cache cannot safely
  # restore runner-managed /usr/local SDK directories as an unprivileged user.
  # A workspace-local SDK is cacheable and avoids repeating multi-GB downloads.
  SDK="$WORKDIR_PHONE/sdk"
  mkdir -p "$SDK"
  if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 -o /tmp/cmdtools.zip \
      https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
    rm -rf "$SDK/cmdline-tools"; mkdir -p "$SDK/cmdline-tools"
    unzip -q -o /tmp/cmdtools.zip -d "$SDK/cmdline-tools"
    mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
  fi
  AVD_HOME_DIR="$WORKDIR_PHONE/avd"; mkdir -p "$AVD_HOME_DIR"
  export ANDROID_SDK_ROOT="$SDK" ANDROID_HOME="$SDK" ANDROID_AVD_HOME="$AVD_HOME_DIR"
  export PATH="$SDK/cmdline-tools/latest/bin:$SDK/platform-tools:$SDK/emulator:$PATH"
  IMG_PKG="$PHONE_SYSTEM_IMAGE"
  IMG_DIR="$SDK/system-images/android-${ANDROID_API_LEVEL}/google_apis/${ANDROID_ABI}"
  SDKMANAGER_LOG="$WORKDIR_PHONE/sdkmanager.log"
  : > "$SDKMANAGER_LOG"
  # Keep details in the workspace so a failed SDK package fetch can be diagnosed.
  if [ ! -x "$SDK/emulator/emulator" ] || [ ! -s "$IMG_DIR/system.img" ]; then
    yes | sdkmanager --licenses >>"$SDKMANAGER_LOG" 2>&1 || true
    if [ ! -x "$SDK/emulator/emulator" ]; then
      sdkmanager "emulator" "platform-tools" >>"$SDKMANAGER_LOG" 2>&1 \
        || { tail -n 100 "$SDKMANAGER_LOG" >&2; exit 1; }
    fi
    if [ ! -s "$IMG_DIR/system.img" ]; then
      sdkmanager "$IMG_PKG" >>"$SDKMANAGER_LOG" 2>&1 \
        || { tail -n 100 "$SDKMANAGER_LOG" >&2; exit 1; }
    fi
  fi
  if [ -x "$SDK/emulator/emulator" ] && [ -s "$IMG_DIR/system.img" ] \
     && [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "runtime_cache_ready=true" >> "$GITHUB_OUTPUT"
  fi
  if [ ! -d "$AVD_HOME_DIR/phone.avd" ]; then
    echo no | avdmanager create avd -n phone -k "$IMG_PKG" -d pixel_5 --force >/dev/null 2>&1 \
      || echo no | avdmanager create avd -n phone -k "$IMG_PKG" --force >/dev/null
  fi
  CFG="$AVD_HOME_DIR/phone.avd/config.ini"
  set_avd_config() {
    local key="$1" value="$2"
    if grep -q "^${key}=" "$CFG"; then
      sed -i "s|^${key}=.*|${key}=${value}|" "$CFG"
    else
      printf '%s=%s\n' "$key" "$value" >> "$CFG"
    fi
  }
  # Configure the guest before the emulator reads config.ini.
  set_avd_config hw.ramSize "${RAM_MB}M"
  set_avd_config disk.dataPartition.size "${DISK_GB}G"
  set_avd_config hw.lcd.width 432
  set_avd_config hw.lcd.height 768
  set_avd_config hw.lcd.density 200
  set_avd_config hw.cpu.ncore "$CPU_CORES"
  set_avd_config hw.keyboard no
fi
# Both screen URLs require the official noVNC stack. Wait for phase 1's
# installer to finish completely, even if its first package files appeared;
# never launch a second apt-get while the first process may own dpkg's lock.
if [ -f "$NOVNC_INSTALL_PID" ] && [ ! -f "$NOVNC_INSTALL_STATUS" ]; then
  echo ">>> Waiting for the noVNC package install started during phase 1..."
  wait_for_novnc_install 180 || true
fi
if [ -f "$NOVNC_INSTALL_PID" ] && [ ! -f "$NOVNC_INSTALL_STATUS" ]; then
  echo ">>> noVNC install is still running; waiting rather than racing dpkg..."
  wait_for_novnc_install 120 || true
fi
if [ -f "$NOVNC_INSTALL_PID" ] && [ ! -f "$NOVNC_INSTALL_STATUS" ] \
   && kill -0 "$(cat "$NOVNC_INSTALL_PID")" 2>/dev/null; then
  echo "The original noVNC installer has not finished; refusing to start a competing apt-get." >&2
  tail -n 40 "$NOVNC_INSTALL_LOG" 2>/dev/null || true
  exit 1
fi
if ! novnc_ready; then
  echo ">>> Installing/retrying the required noVNC stack..."
  rm -f "$NOVNC_INSTALL_STATUS"
  install_result=0
  install_novnc_stack || install_result=$?
  printf '%s\n' "$install_result" > "$NOVNC_INSTALL_STATUS"
  if [ "$install_result" -ne 0 ] || ! novnc_ready; then
    echo "Required noVNC packages are unavailable; refusing to start a phone without a real noVNC screen." >&2
    tail -n 40 "$NOVNC_INSTALL_LOG" 2>/dev/null || true
    exit 1
  fi
fi
if ! novnc_ready; then
  echo "Required noVNC stack did not become ready; no phone screen will be started." >&2
  tail -n 40 "$NOVNC_INSTALL_LOG" 2>/dev/null || true
  exit 1
fi
USE_VNC=1
echo ">>> Required noVNC + scrcpy stack: ready"
Xvfb :99 -screen 0 432x768x24 -nolisten tcp > xvfb.log 2>&1 &
echo $! > xvfb.pid
export DISPLAY=:99 SDL_VIDEODRIVER=x11 SDL_AUDIODRIVER=dummy QT_XCB_GL_INTEGRATION=none QT_QPA_PLATFORM=xcb
sleep 2
if ! kill -0 "$(cat xvfb.pid)" 2>/dev/null; then
  echo "Xvfb failed to start; noVNC cannot display the phone." >&2
  tail -n 40 xvfb.log 2>/dev/null || true
  exit 1
fi
HOST_ARCH="$(uname -m)"
BOOT_WAIT_ATTEMPTS=120
SCREEN_START_TIMEOUT=180
if [ "$CVD_MODE" = "1" ]; then
  BOOT_WAIT_ATTEMPTS=180
  SCREEN_START_TIMEOUT=960
  launch_android_runtime() {
    # cvd setup may add the runner to supplementary groups. Re-enter
    # the same account through sudo so this process receives the refreshed
    # group list without requiring a runner reboot.
    nohup sudo -u "$USER" -H env HOME="$HOME" PATH="$PATH" \
      NISH_CVD_REAL_QEMU="$QEMU_REAL" \
      cvd --group_name="$CVD_GROUP" create \
      --vm_manager=qemu_cli --qemu_binary_dir="$QEMU_WRAPPER_DIR" \
      --host_path="$CVD_DIR" --product_path="$CVD_DIR" \
      --cpus="$CPU_CORES" --memory_mb="$RAM_MB" \
      --blank_data_image_mb="$((DISK_GB * 1024))" --data_policy=always_create \
      --gpu_mode=guest_swiftshader > "$CVD_LOG" 2>&1 &
    echo $! > "$WORKDIR_PHONE/cvd.pid"
  }
  emu_alive() { cvd --group_name="$CVD_GROUP" status >/dev/null 2>&1; }
  launch_android_runtime
  sleep 10
  if ! emu_alive; then
    echo "Android 15 ARM64 Cuttlefish did not start with QEMU TCG software emulation." >&2
    tail -n 100 "$CVD_LOG" 2>/dev/null || true
    exit 1
  fi
else
  ACCEL="off"
  # Use KVM only when the guest and runner use the same CPU architecture.
  if [ "$ANDROID_ABI:$HOST_ARCH" = "x86_64:x86_64" ] \
     && [ -w /dev/kvm ] && "$SDK/emulator/emulator" -accel-check >/dev/null 2>&1; then
    ACCEL="on"
  fi
  launch_android_runtime() {
    # Keep emulator controls out of the screen; scrcpy mirrors the guest only.
    # GitHub-hosted x86 runners often have no KVM. The emulator requires this
    # explicit opt-in before it will run with -accel off using QEMU TCG.
    local emulator_args=(
      -avd phone -no-window -no-audio -no-boot-anim
      -gpu swiftshader_indirect -accel "$1" -memory "$RAM_MB" -cores "$CPU_CORES"
      -partition-size "$((DISK_GB * 1024))" -port 5554 -no-snapshot
      -netdelay none -netspeed full -camera-back none -camera-front none -no-metrics
    )
    if [ "$1" = "off" ]; then
      echo "KVM unavailable; explicitly enabling Android Emulator TCG software mode."
      nohup env ANDROID_I_WANT_MY_TCG=yes "$SDK/emulator/emulator" "${emulator_args[@]}" \
        > emulator.log 2>&1 &
    else
      nohup "$SDK/emulator/emulator" "${emulator_args[@]}" > emulator.log 2>&1 &
    fi
    echo $! > emulator.pid
  }
  emu_alive() { [ -f emulator.pid ] && kill -0 "$(cat emulator.pid)" 2>/dev/null; }
  launch_android_runtime "$ACCEL"; sleep 12
  if ! emu_alive && [ "$ACCEL" = "on" ]; then
    ACCEL="off"; launch_android_runtime off; sleep 12
  fi
  if ! emu_alive; then
    echo "Headless Android Emulator failed; refusing to start a phone without a screen mirror." >&2
    tail -n 60 emulator.log 2>/dev/null || true
    exit 1
  fi
fi
echo "$(date -u +%H:%M:%S) vnc_stack=$USE_VNC android_runtime_alive=yes" >> supervisor.log 2>/dev/null || true

# Bring up noVNC while Android provisions. It captures the fixed portrait
# Xvfb surface; the emulator UI is headless and only scrcpy is shown there.
: > vnc.log
x11vnc -display :99 -forever -shared -noxdamage -threads -defer 10 -wait 10 -nowf -nowcr \
  -xkb -repeat -rfbport 5900 -passwd "$VNC_PASSWORD" > vnc.log 2>&1 &
echo $! > vnc.pid
: > websockify.log
websockify --web=/usr/share/novnc 127.0.0.1:6080 127.0.0.1:5900 > websockify.log 2>&1 &
echo $! > websockify.pid
vnc_ports_ready() {
  python3 -c 'import socket; ss=[socket.create_connection(("127.0.0.1", p), timeout=1) for p in (5900,6080)]; [s.close() for s in ss]' >/dev/null 2>&1
}
for _ in $(seq 1 60); do
  vnc_ports_ready && break
  sleep 1
done
if ! vnc_ports_ready; then
  echo "x11vnc/websockify did not become ready; refusing a phone without a noVNC screen." >&2
  tail -n 40 vnc.log 2>/dev/null || true
  tail -n 40 websockify.log 2>/dev/null || true
  exit 1
fi
: > cloudflared-novnc.log
cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:6080" > cloudflared-novnc.log 2>&1 &
echo $! > cloudflared-novnc.pid
NOVNC_URL=""
for _ in $(seq 1 45); do
  NOVNC_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' cloudflared-novnc.log | head -n1 || true)"
  [ -n "$NOVNC_URL" ] && break
  sleep 2
done
if [ -n "$NOVNC_URL" ] && [ -n "${AIVEN_DATABASE_URL:-}" ] && [ -n "${PHONE_ID:-}" ]; then
  VIEWER_URL="$VIEWER_URL" TUNNEL_URL="$NOVNC_URL" PHONE_PASSWORD="$VNC_PASSWORD" PHONE_ID="$PHONE_ID" \
    python3 "$REPO_ROOT/scripts/mobile-phone/save_phone.py" >/dev/null 2>&1 || true
elif [ -z "$NOVNC_URL" ]; then
  echo "Direct noVNC tunnel unavailable; the primary viewer tunnel remains active." >> supervisor.log
fi

adb start-server >/dev/null 2>&1 || true
(
  BOOTED=0
  for _ in $(seq 1 "$BOOT_WAIT_ATTEMPTS"); do
    if [ "$(adb -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" = "1" ]; then
      BOOTED=1
      break
    fi
    sleep 5
  done
  if [ "$BOOTED" != "1" ]; then
    echo "Android did not finish booting; scrcpy cannot start the noVNC display."
    exit 1
  fi
  S="adb -s $SERIAL shell"
  $S settings put global device_provisioned 1 >/dev/null 2>&1 || true
  $S settings put secure user_setup_complete 1 >/dev/null 2>&1 || true
  $S settings put global setup_wizard_has_run 1 >/dev/null 2>&1 || true
  for pkg in com.google.android.setupwizard com.android.setupwizard; do
    $S pm disable-user --user 0 "$pkg" >/dev/null 2>&1 || true
  done
  $S wm size 432x768 >/dev/null 2>&1 || true
  $S wm density 200 >/dev/null 2>&1 || true
  $S settings put system accelerometer_rotation 0 >/dev/null 2>&1 || true
  $S settings put system screen_off_timeout 2147483647 >/dev/null 2>&1 || true
  $S svc power stayon true >/dev/null 2>&1 || true
  $S input keyevent 224 >/dev/null 2>&1 || true
  echo "native bridge: $($S getprop ro.dalvik.vm.native.bridge 2>/dev/null | tr -d '\r')" >> supervisor.log 2>/dev/null || true
  $S settings put global package_verifier_enable 0 >/dev/null 2>&1 || true
  $S settings put global verifier_verify_adb_installs 0 >/dev/null 2>&1 || true
  $S settings put secure install_non_market_apps 1 >/dev/null 2>&1 || true
  $S settings put global wifi_on 1 >/dev/null 2>&1 || true
  $S svc wifi enable >/dev/null 2>&1 || true
  HOME_COMP="$($S cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null | tr -d '\r' | tail -n1 || true)"
  [ -n "$HOME_COMP" ] && $S cmd package set-home-activity "$HOME_COMP" >/dev/null 2>&1 || true
  $S settings put secure show_ime_with_hard_keyboard 1 >/dev/null 2>&1 || true
  $S wm dismiss-keyguard >/dev/null 2>&1 || true
  $S input keyevent 3 >/dev/null 2>&1 || true

  # Mirror only the Android display. This removes the Emulator host toolbar and
  # modal warnings. Keep scrcpy control and clipboard autosync enabled so VNC
  # keyboard/mouse events and the noVNC clipboard reach Android.
  SCRCPY_LOG="$WORKDIR_PHONE/scrcpy.log"
  : > "$SCRCPY_LOG"
  SDL_VIDEODRIVER=x11 SDL_AUDIODRIVER=dummy nohup scrcpy --fullscreen --prefer-text \
    --window-borderless --window-title NishCloudPhone --max-size 768 \
    > "$SCRCPY_LOG" 2>&1 &
  SCRCPY_PID=$!
  printf '%s\n' "$SCRCPY_PID" > "$WORKDIR_PHONE/scrcpy.pid"
  SCREEN_READY=0
  for _ in $(seq 1 60); do
    SCRCPY_WINDOW="$(xdotool search --onlyvisible --name 'NishCloudPhone' 2>/dev/null | head -n1 || true)"
    if [ -n "$SCRCPY_WINDOW" ]; then
      xdotool windowraise "$SCRCPY_WINDOW" >/dev/null 2>&1 || true
      xdotool windowfocus --sync "$SCRCPY_WINDOW" >/dev/null 2>&1 || true
      touch "$SCREEN_READY_FILE"
      SCREEN_READY=1
      break
    fi
    if ! kill -0 "$SCRCPY_PID" 2>/dev/null; then break; fi
    sleep 1
  done
  if [ "$SCREEN_READY" != "1" ]; then
    echo "scrcpy did not create its display window; leaving the screen in starting state."
    tail -n 40 "$SCRCPY_LOG" 2>/dev/null || true
    exit 1
  fi

  for _ in 1 2 3 4 5 6; do sleep 30; $S input keyevent 224 >/dev/null 2>&1 || true; $S svc wifi enable >/dev/null 2>&1 || true; done
) > setup-skip.log 2>&1 &
echo $! > setup-skip.pid

if [ "${START_ONLY:-0}" = "1" ]; then
  for _ in $(seq 1 "$SCREEN_START_TIMEOUT"); do
    [ -f "$SCREEN_READY_FILE" ] && exit 0
    if ! emu_alive; then break; fi
    sleep 1
  done
  echo "Phone screen mirror did not become ready; refusing to report a live phone." >&2
  tail -n 40 setup-skip.log 2>/dev/null || true
  tail -n 40 "$WORKDIR_PHONE/scrcpy.log" 2>/dev/null || true
  exit 1
fi
DEADLINE=$(( $(date +%s) + SESSION_MINUTES * 60 ))
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  emu_alive || { echo "phone stopped"; exit 1; }
  sleep 30
done
exit 0
