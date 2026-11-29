# M20: Claude Code `--add-dir` skill loading (measured)

Date: 2026-11-27. Claude Code `2.1.332 (Claude Code)` (`claude --version`). Windows 11.

Setup: scratch folder `test/tmp/m20-add-dir-20261126234501/`, `--add-dir` path
`<scratch>/.wiretap/skills-31499`, skills under its `.claude/skills/`. The interactive session was run by the owner
in a terminal whose working directory was the repository root:
`claude --add-dir "<scratch>/.wiretap/skills-31499"`. The controller wrote, changed and recycled the skill files
while that session ran; the owner reported what `/skills` and the answers showed.

| Check | What was done | What was seen | Result |
|---|---|---|---|
| (a) load at launch | Skill `M20-Probe_mod__first` (word `lantern-41`) present before launch. Also `claude -p "Use the M20-Probe_mod__first skill: what is the first M20 probe word? Answer with the word only." --add-dir <dir>` | `-p` printed `lantern-41`; in the interactive session `/skills` listed `M20-Probe_mod__first` (owner: "Yes") | Pass |
| (b) added while running | `M20-Probe_mod__second` written mid-session; later `M20-Probe_mod__third` written mid-session, `/skills` run about 10 s later | Second: listed only after `/reload-skills` (owner ran `/skills` soon after the write; Inferred: the watcher had not yet seen the new folder). Third: listed without `/reload-skills` | Pass (third probe); note the pickup delay |
| (c) changed while running | First skill's word changed to `lantern-42` | "`Skill(M20-Probe_mod__first)` Loaded skill. The first M20 probe word is lantern-42." | Pass |
| (d) removed while running | `M20-Probe_mod__second` folder recycled with `trash` (confirmed gone) | `/skills` no longer lists it (owner: "Its gone") | Pass |
| (e) agent edit in the folder (optional) | Owner asked the session to append "Probe edit." to the first skill's SKILL.md | The file gained the line "Probe edit." (read on disk); the owner reports Claude Code did not ask permission. The permission mode of that session was not recorded | Edit made with no prompt |

Verdict: (a) to (d) pass. A skill folder named like `<moduleId>__<name>` (capitals, hyphen, single and double
underscores) loads from `.claude/skills/` inside an `--add-dir` folder whose path holds a dot folder
(`.wiretap`), and additions, changes and removals are picked up in the running session without a restart. A new
skill folder can take some seconds to appear; the delay was not measured.
