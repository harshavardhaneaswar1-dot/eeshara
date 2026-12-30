# Change Requests (for GitHub mobile / web)

Use this file to tell the desktop coding agent what to change. You can edit
this file directly on GitHub (phone or computer), commit to `master`, and the
agent will pick it up on the desktop.

## How to add a request on GitHub

1. Open this file in the GitHub app or website on the `master` branch.
2. Tap the pencil (Edit) button.
3. Scroll to **Pending requests** and add one numbered item at the bottom.
4. Keep one change per item. Write the screen name and what you want to happen.
5. Commit the change to `master` with a message like:
   `Request: fix downloads header` or `Request: add sleep timer 45 min`.
6. The desktop agent will pull `master`, read this file, do the work, verify
   it, commit the code, and mark the item `[DONE]` with the commit short hash.

If GitHub asks where to commit, choose **Commit directly to the `master`
branch**. If it insists on a branch, create a branch and open a pull request
to `master`.

## Request template (copy this)

```
### R-001 - Short title
- Screen / area: (e.g. Home, Search, Downloads, Assistant, Settings)
- What happens now:
- What should happen instead:
- Priority: High / Medium / Low
- Extra notes or screenshot: (optional)
```

## Rules

- **Do not paste secrets** (API keys, passwords, tokens) into this file. They
  are stored on the device only.
- One request per number so nothing gets mixed up.
- Be specific with names you see on screen (button labels, tab names, exact
  error text).
- You can edit or delete a pending item before it is done; after it is done,
  leave the `[DONE]` line so there is a history.
- Bugs and new ideas are both fine. Please mention if it is a bug (something
  is broken) or a feature (something new you want).

## Pending requests

<!-- Add new requests below this line. Keep the newest at the bottom. -->

### R-001 - Example request (delete this when you add your first one)
- Screen / area: Home
- What happens now: Example - the greeting stays the same all day.
- What should happen instead: Example - say good morning / afternoon / evening.
- Priority: Low
- Extra notes or screenshot:

## Completed requests

<!-- The agent moves finished items here and marks them [DONE]. -->
