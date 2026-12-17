# PressRecall Ask: Burn The Chat entry draft

Draft only. Nothing here has been posted. Record the video with the
synthetic campaign from `node scripts/seed-ask-demo.mjs`, sandbox mode, no
real names or data.

## Video script (about 1 minute)

**Setup before recording:** `npm start`, then `node scripts/seed-ask-demo.mjs`.
Sign in as `act_buyer` and open the printed Ask link. Browser at 1280 px
wide, zoom 110 %.

| Time | On screen | Voice-over |
|---|---|---|
| 0–5 s | The workspace for "Harborlight Fest (synthetic)" with its six numbered cards. | "The festival moved a day. Which posters still show the old date, and what will fixing them cost?" |
| 5–18 s | Click **Ask about this campaign**, press "Which posters show the old date?". The wall map streams in with site B lit as *Reprint needed*, then the stale-site card. | "Ask in plain words. OpenUI picks a wall map and the stale site. Every state comes from PressRecall's own planner." |
| 18–31 s | Press "Why is site B a reprint?". The stale-site card shows the planner's reason (ink field differs) and the reprint cost range. | "Why a reprint? The reason is the planner's, not the model's: the date is printed in ink, so a redirect can't fix it." |
| 31–45 s | Press "What will a reprint cost?". The quote table streams in: two shops, arrival order, proof badge, quote hash. | "Cost? Both shop quotes, in the order they arrived, with the bound proof. It never picks one for you." |
| 45–55 s | Point at the dashed **Approve and pay** card with the SANDBOX banner, then the "Replay layout" badge. Click **Open site B in the workspace** and show the focused site card. | "Generated screens can only open a card. Approving and paying stay in the fixed workspace cards, in sandbox." |
| 55–60 s | Title card: repo link and one line. | "OpenUI does the screen. PressRecall does the facts. github.com/gnanam1990/pressrecall" |

On-screen line for the last card:
"OpenUI does: picks and orders the right recall screen for each question. PressRecall computes every state and price."

## Post text

> **PressRecall Ask**: ask a print recall in plain words, get the right screen.
>
> When an event date changes, PressRecall already knows which posters are
> stale, why, and what each reprint quote says. Ask turns a question like
> "Which posters show the old date?" or "What will a reprint cost?" into an
> OpenUI screen (wall map, stale-site card, quote comparison, acceptance
> report) built only from PressRecall's own facts. Generated buttons only
> open a workspace card; approving and paying stay with a person, in
> sandbox. Works without a model key in replay mode.
>
> Track: Application
> Repo: https://github.com/gnanam1990/pressrecall
> Video: [VIDEO LINK]

## Before posting (from the plan's 4.7 checklist)

- [ ] OpenUI does real work: each of the four questions gets a different screen.
- [ ] Replay mode works without a key.
- [ ] Every number on screen traces back to a PressRecall fact.
- [ ] No secrets in the repo or the client bundle.
- [ ] README has run steps, what OpenUI does, and honest limits.
- [ ] Video recorded with the synthetic campaign only.
- [ ] Owner OK given for the post.
