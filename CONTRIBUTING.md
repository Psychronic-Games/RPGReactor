# Contributing to RPG Reactor

Thanks for taking a look! You don't need to be an expert, and not every contribution is code.

## Ways to help

- **Try your own project.** Open a copy of an RPG Maker MV or MZ project and tell us what breaks.
- **Report a bug.** [Open an issue](https://github.com/Psychronic-Games/RPGReactor/issues) with your system, the RPG Reactor version, the steps, and a screenshot if you have one.
- **Check a translation.** The editor comes in 18 languages, and native speakers will spot things we can't.
- **Improve the docs.** If something confused you, it probably confuses others.
- **Write code.** Look for issues marked [good first issue](https://github.com/Psychronic-Games/RPGReactor/labels/good%20first%20issue).

Have a question or an idea? Come talk on [Discord](https://discord.gg/7ZWa2mx).

## Getting set up

Follow [Run From Source](README.md#run-from-source) in the README. You need Node.js 22 or newer and NW.js.

To look around without installing anything, use the [browser version](https://web.rpgreactor.org/).

## Where things are

- `editor/src/`: the editor
- `runtime/`: the engine that runs the games
- `runtime/reactor_3d*.js`: the 3D side, built on Three.js
- `editor/tests/`: the tests
- `template/Demo/`: the sample project

## Sending a pull request

1. For anything big, open an issue or ask on Discord first, so nobody's work is wasted.
2. Keep each pull request to one change.
3. From `editor/`, run `npm run test:changed`. It runs only the tests your change affects.
4. Say what you changed and how you tried it. Add a screenshot if it can be seen.

Please keep existing RPG Maker MV and MZ projects working, and don't add art, sound or code you don't have the right to share.

AI tools are fine to use. Please understand and test what you send, because you'll be the one answering questions about it.

By contributing, you agree that your work is shared under the project's [MIT License](LICENSE).
