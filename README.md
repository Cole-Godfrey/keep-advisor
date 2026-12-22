# keep-advisor

claude code [turns off `/advisor` on january 5](https://code.claude.com/docs/en/advisor). this mod keeps one around.

claude works as usual, but asks a second model to check its thinking before it settles on a plan and before it says it's done. you see what it asked, what it was told and what that cost.

![claude asks sonnet to check its work. sonnet spots that the new save function drops the file's permissions, and claude goes back to fix it.](advice.png)

that's a real run with haiku doing the work and sonnet advising. nobody told it to ask.

## install

```
claude plugin install keep-advisor --marketplace Cole-Godfrey/keep-advisor
```

it starts with the model you had picked for the built-in advisor, or opus if you hadn't picked one. while the built-in one is still on, run `/advisor off` so claude doesn't ask both.

## commands

| | |
| - | - |
| `/advice` | show the model and what it has cost so far |
| `/advice fable` | change the model: fable, opus, sonnet, haiku or a full model id |
| `/advice off` | stop asking. `/advice on` to start again |
| `/advice agents` | let subagents ask too. run it again to undo |
| `/advice limit 5` | ask at most 5 times a session. 0 for no limit |

## what's different from the built-in one

- you can always read the advice, and what it cost is right under it.
- asking again is cheaper. the built-in advisor [reads the whole conversation from scratch](https://code.claude.com/docs/en/advisor#impact-on-prompt-caching) every time. this one gets the part it already read from the cache if it last asked within five minutes. in the run above that was 79% of the second ask.
- subagents don't ask unless you let them.
- any model can advise any other, and you can set a limit.

## good to know

- you can also keep the built-in advisor for now by setting `CLAUDE_CODE_ENABLE_DEPRECATED_ADVISOR=1`. use this mod if you don't want to rely on that, or want the differences above.
- asks count toward your plan or api bill like any other request. the dollar amount is claude code's own estimate at api prices.
- the conversation goes where claude code already sends it and nowhere else.
- the advisor only reads text. images show up as `[image]`.
- i tested it with sonnet and opus advising, on claude code 2.1.354. i haven't tried fable, bedrock or vertex. if something breaks there, open an issue.
- not made by anthropic.
