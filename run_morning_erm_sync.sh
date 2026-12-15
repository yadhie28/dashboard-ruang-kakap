#!/bin/zsh
set -euo pipefail
cd /Users/rusmulyadiiskandar/.gemini/antigravity/scratch/dashboard-ruang-kakap
/usr/bin/python3 simrs_morning_sync.py --publish >> morning_sync.log 2>&1

