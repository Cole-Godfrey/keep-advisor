# keep-advisor

keep-advisor is a claude code mod (a plugin that runs inside claude code) that gives you an advisor after anthropic [turns off `/advisor`](https://code.claude.com/docs/en/advisor) on january 5, 2027.

an advisor is a second model that reads the conversation and checks claude's thinking, while your main model stays the same. the mod tells claude to ask it before settling on a plan and again before saying the work is done.

![claude asks sonnet to check its work. sonnet spots that the new save function drops the file's permissions, and claude says how it will fix that.](advice.png)

in this run haiku did the work and sonnet advised. the prompt didn't mention an advisor, and haiku only asked once its code was written. sonnet noticed that the new save function would drop the file's permissions, so haiku fixed that and added a test for it before finishing. on the same task sonnet and opus asked twice, once before writing any code and once before finishing.

## install

run this in your shell, then start a new claude code session.

```
claude plugin install keep-advisor --marketplace Cole-Godfrey/keep-advisor
```

it starts with the model you had picked for the built-in advisor, or opus if you hadn't picked one. if the built-in advisor is still on, turn it off with `/advisor off`, because otherwise claude has two to ask.

## asking for a check

claude still decides when to ask, so sometimes it won't. if you want a check, say so in your prompt. each of these got it to ask in a test run, with haiku as the main model and sonnet advising:

- `fix save() so a crash can't leave a broken file, and check your plan with the advisor before you write it.`
- `is the new migration safe to run while the app is up? ask the advisor too.`
- `review my last commit, then ask the advisor what you missed.`

## commands

- `/advice` shows which model is advising and what it has cost this session.
- `/advice fable` changes the model. it takes fable, opus, sonnet, haiku or a full model id.
- `/advice off` stops claude from asking, and `/advice on` brings the advisor back.
- `/advice agents` lets subagents ask too, and running it again stops them.
- `/advice limit 5` lets claude ask up to 5 times a session, and `/advice limit 0` removes the limit.

## how it differs from the built-in advisor

you can keep the built-in advisor after january 5 by setting `CLAUDE_CODE_ENABLE_DEPRECATED_ADVISOR=1`, but the docs don't say how long that will work. this mod doesn't depend on it, and a few things work differently.

the advice is printed in full with its estimated cost under it. the built-in advisor only [shows it when you press ctrl+o](https://code.claude.com/docs/en/advisor#what-you-see-during-a-session), and only if it came back readable.

asking again costs less. the built-in advisor [rereads the whole conversation](https://code.claude.com/docs/en/advisor#impact-on-prompt-caching) for every question, while this one takes what it already read from the prompt cache if the last question was less than five minutes ago. in a test with about 235k tokens of conversation, sonnet's first answer cost about $0.60 and the second, a few seconds later, about $0.03. you save less when a lot happens in between: in six short test runs, between 33% and 87% of the second question came from the cache.

subagents can't ask unless you allow it. they inherit the built-in advisor, and [one user who counted 30 days of calls](https://github.com/anthropics/claude-code/issues/118732#issuecomment-7908123503) found that 207 of 267 came from subagents.

the mod doesn't compare the two models, so a cheaper one can advise a stronger one. the built-in advisor has to rank at or above your main model.

## before you rely on it

the mod adds one tool that claude uses to ask, the `/advice` command, and a note in each conversation that tells claude when to ask. it also draws the question and the advice in the chat. it doesn't touch your other tools.

each question counts toward your plan or api bill like any other request. the dollar amount is claude code's own estimate at api prices. in test runs with 5k to 17k tokens of conversation, a question cost between $0.01 and $0.08. it costs more as the conversation grows, because the advisor reads all of it.

the conversation reaches the advisor through claude code's own connection, and the mod doesn't send it anywhere else. the only thing it saves is your `/advice` settings. the advisor only gets text, so it sees `[image]` where a picture was.

it's been tested on macos with claude code 2.1.354, using haiku, sonnet and opus as the main model and sonnet or opus advising. windows, linux, fable, bedrock and vertex haven't been tested, so please [open an issue](https://github.com/Cole-Godfrey/keep-advisor/issues) if something breaks there.

this is a community project that anthropic didn't make.
