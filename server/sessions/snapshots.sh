# Copies of a session's folder. Files that did not change are shared with the copy before, so they take no space.
# Runs in the box. Arguments: <store> <folder> take <session> | changes <copy> | restore <copy>
set -euo pipefail
store=$1 folder=$2 action=$3 name=$4
mkdir -p "$store" "$folder"
if [ "$action" != take ] && [ ! -d "$store/$name" ]; then
  echo "The copy of the files from then is no longer in the box" >&2
  exit 1
fi

# Makes the second folder like the first, without what Git ignores and what a program can make again.
# It deletes last, so that a .gitignore that was put back counts. Without .git, commits stay as they are.
# --link-dest shares the files that did not change with an earlier copy.
mirror() {
  rsync --archive --delete-after --modify-window=-1 --filter=':- .gitignore' \
    --exclude={.git,.cortex,node_modules,.venv,venv,__pycache__,target,.next,dist} "$@"
}

case $action in
  take)
    last=$(ls "$store" | tail -1)
    new=$(date +%s%N)-$name
    mirror --link-dest="$store/$last" "$folder/" "$store/$new" || { rm -rf "${store:?}/$new"; exit 1; }
    echo "$new"
    ;;
  restore) mirror --no-times "$store/$name/" "$folder" ;; # as new files, or a build would think it is up to date
  changes)
    both=$(mktemp -d "$store-XXXX")
    trap 'rm -rf "$both"' EXIT
    cp -al "$store/$name" "$both/a"
    mirror --link-dest="$both/a" "$folder/" "$both/b"
    cd "$both"
    # For a file that is only in one of them, git names that one twice.
    { git diff --no-index --no-prefix --no-color --no-ext-diff a b || [ $? = 1 ]; } |
      sed -E 's#^diff --git [ab]/(.*) [ab]/\1$#diff --git a/\1 b/\1#'
    ;;
esac
