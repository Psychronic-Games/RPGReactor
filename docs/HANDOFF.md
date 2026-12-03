# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-03)

- **Development:** **0.99.8.2** released 2026-12-03; the next version is opened when work after it starts. Runtime **20261202.3**, synced into all 16 on the desktop. NW.js **0.120.0** in all three folders. **Steam:** release 21 January 2027, $9.99, Coming Soon by 7 January; kit in `docs/steam/`; first build in review since 11-22. The Demo: single player, creator off, Graphics Backend Auto (`System.json`): say so before a deploy.
- **CI:** green on main ([47017617891](https://github.com/Psychronic-Games/RPGReactor/actions/runs/47017617891), the commit 0.99.8.2 was cut from). No pull requests open; issue 112 closed by the owner.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), which holds only the Demo in `template/`, and an MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), which holds all 16.
- **Published:** [0.99.8.2](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.2), Latest, with five pictures; the whole suite before the cut: 10,479 passed, 12 skipped. README What's new and pictures are 0.99.8.2's. The itch devlog covering 0.99.8 to 0.99.8.2 is drafted, not posted (`docs/posts/itch-devlog-0.99.8.2.md`, plain text beside it).
- **Live demo:** demo.rpgreactor.org, the owner's VPS (Debian 13; the live Engine runs), at runtime 20261115.12: the owner's account and one kept test account, `E2EChat1`. Admin: `/reactor-online/admin`, password in the server's `reactor-online/config.php`. Deploy from the desktop: `deploy-vps.cjs`, about a minute.
- **Forge:** humans have the new head (`CharacterHeadSwap.js`) since 2026-11-29; Props **62**, clothing Preview 61. Appearance remains under review. The next structural step is [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Faces:** the owner works on them in a separate session with another model, which may edit this tree. Leave face code alone unless asked, and check `git status` before scripted edits.
- **HDR overlay bloom:** a sidecar can ask for `bloom.downsample: "high"`, which averages before the bloom threshold as OT2 does, so thin bright rays no longer bloom into thick bands (runtime 20261203.2, branch `fix/hdr-bloom-downsample-quality`). Opt-in; the other HDR effects are unchanged.
- **Resume:** use [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). Preserve fixed gameplay timing. V-Sync is on by default, a project setting; F2 still shows what the machine could draw.
