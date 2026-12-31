# Copies of a session's folder, as commits in a git store of Cortex's own. Runs in the box.
# Arguments: <store> <folder> take | changes <snapshot> | restore <snapshot>
set -euo pipefail
export GIT_DIR=$1
folder=$2 action=$3 snapshot=${4:-}

if [ ! -d "$GIT_DIR" ]; then
  git init --quiet --bare "$GIT_DIR"
  git config core.bare false
fi
mkdir -p "$folder"
cd "$folder"
export GIT_WORK_TREE=$PWD

# Folders a program can make again. The folder's own .gitignore counts too.
skipped=(node_modules .venv venv __pycache__ target .next dist)
printf '%s\n' "${skipped[@]}" > "$GIT_DIR/info/exclude"

# First tell git what the folder holds now. It does not look into projects that have a git of their own,
# so the files of those are named one by one.
skip=(-false)
for name in "${skipped[@]}"; do skip+=(-o -name "$name"); done
mapfile -d '' projects < <(find . -mindepth 2 \( "${skip[@]}" \) -prune -o -name .git -printf '%P\0' -prune)
projects=("${projects[@]%/.git}")
git add --all -- . "${projects[@]/#/:(exclude,literal)}"

files_of() {
  git ls-files -z -- ":(literal)$1" # known from before, and perhaps deleted since
  env -u GIT_DIR -u GIT_WORK_TREE git -C "$1" ls-files -z --cached --others --exclude-standard |
    while IFS= read -r -d '' file; do printf '%s\0' "$1/$file"; done
}
for project in "${projects[@]}"; do
  files_of "$project" |
    while IFS= read -r -d '' file; do if [ ! -d "$file" ]; then printf '%s\0' "$file"; fi; done |
    git update-index -z --add --remove --replace --stdin
done

case $action in
  take)
    tree=$(git write-tree)
    id=$(git -c user.name=Cortex -c user.email=cortex@localhost commit-tree -m snapshot "$tree")
    git update-ref "refs/snapshots/$id" "$id" # or git would clean it up one day
    echo "$id"
    ;;
  changes) git diff --cached --no-color --no-ext-diff "$snapshot" ;;
  restore) git read-tree --reset -u "$snapshot" ;;
esac
