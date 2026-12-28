#!/usr/bin/env bash
# Generates test streams that imitate what Twitch serves (MPEG-TS, and fMP4 with H.264/AV1/HEVC).
set -euo pipefail
cd "$(dirname "$0")/media"
D=${D:-60}
gen() { # name size fps color format codec...
  local n=$1 s=$2 r=$3 hue=$4 f=$5; shift 5; mkdir -p "$n"
  local seg=(-hls_segment_type mpegts -hls_segment_filename "$n/%d.ts")
  [ "$f" = fmp4 ] && seg=(-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 -hls_segment_filename "$n/%d.mp4")
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=s=$s:r=$r,hue=h=$hue" -f lavfi -i "sine=f=440:r=48000" -t "$D" \
    "$@" -pix_fmt yuv420p -g $((r*2)) -c:a aac -ac 2 -b:a 128k -f hls -hls_time 2 -hls_list_size 0 "${seg[@]}" "$n/index.m3u8"
}
X264=(-c:v libx264 -preset ultrafast -tune zerolatency -keyint_min 60 -sc_threshold 0)
gen ts1080 1920x1080 30 0 ts "${X264[@]}" &
gen ts360 640x360 30 120 ts "${X264[@]}" &
gen ad 1280x720 30 240 ts "${X264[@]}" &
gen fmp4h264 1920x1080 60 0 fmp4 -c:v libx264 -preset ultrafast -sc_threshold 0 &
wait
gen av1440 2560x1440 30 0 fmp4 -c:v libsvtav1 -preset 12 -crf 45
gen av2160 3840x2160 30 60 fmp4 -c:v libsvtav1 -preset 12 -crf 50
gen hevc1440 2560x1440 30 0 fmp4 -c:v libx265 -preset ultrafast -x265-params "log-level=error:bframes=3:keyint=60:min-keyint=60:scenecut=0:repeat-headers=1" -tag:v hev1
mkdir -p audio
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=f=440:r=48000" -t "$D" -c:a aac -ac 2 -b:a 128k -f hls -hls_time 2 -hls_list_size 0 -hls_segment_filename "audio/%d.ts" audio/index.m3u8
mkdir -p flv
ffmpeg -hide_banner -loglevel error -y -i ts1080/index.m3u8 -c copy -bsf:a aac_adtstoasc -f flv flv/1080.flv
ffmpeg -hide_banner -loglevel error -y -i ts360/index.m3u8 -c copy -bsf:a aac_adtstoasc -f flv flv/360.flv
ffmpeg -hide_banner -loglevel error -y -i audio/index.m3u8 -c copy -bsf:a aac_adtstoasc -f flv flv/audio.flv
