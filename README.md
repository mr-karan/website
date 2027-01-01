# website

Visit at [mrkaran.dev](https://mrkaran.dev)

---

## Stack

- Framework: [Zola](https://www.getzola.org/)
- Theme: made for this site, see below. No front-end dependencies, no build step beyond Zola.
- Deployment: Caddy + Hetzner VPS + Cloudflare
- Analytics: Plausible Analytics

## How it works

The site is a road trip printed from woodblocks: one set of blocks for the land, inked again for the hour on the dial.

- `scripts/blocks` grows the land and draws the buildings. `uv run scripts/cut_blocks.py` cuts them into `static/print`, and only needs running after a change there.
- `static/js/ink.js` holds every colour, by hour and by country. `static/js/press.js` prints the blocks in those inks with WebGL.
- `static/js/site.js` runs the header, menu and dial everywhere. The other scripts belong to one kind of page each: `drive` home, `log` post lists, `road` posts, `range` projects, `posters` travel, `tuner` tags.
- `static/print/still` is what visitors without JavaScript or WebGL see, and `scripts/og` sits behind the share cards. Both were saved from the running site, so they need redoing by hand if the land or the inks change much.

## Projects

`make projects` picks the list and its star counts from GitHub: well starred, or being worked on now. The limits are at the top of `scripts/fetch_all_github_projects.py`. It needs `gh`, logged in.

## Writing

Optional, under `[extra]` in a post:

- `region` is the country it prints in: `city`, `ghats`, `desert`, `hills` or `ladakh`. Without it the tags decide, by the rules in `templates/components/region.html`. `scripts/generate_og_images.py` repeats those rules for the share card.
- `photo` and `place` make a travel post's poster. The photo also becomes its share card.
