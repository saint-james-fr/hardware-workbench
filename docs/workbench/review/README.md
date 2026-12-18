# HWB catalog review UI

Interactive review for [catalog-review-v1.md](../catalog-review-v1.md): change PROOF/PRODUCT/LATER/OUT tags, comments, and sign-off.

## Run

```bash
cd /Users/maxencerobinet/code/apps/hardware-workbench/docs/workbench/review
python3 serve.py
```

Open **http://127.0.0.1:8767/index.html**

Comments sync to **`comments.json`** in this folder (for Cursor agents). Without the server, edits stay in browser localStorage until you export JSON.

## Agent

After you review, tell the agent to read:

`/Users/maxencerobinet/code/apps/hardware-workbench/docs/workbench/review/comments.json`