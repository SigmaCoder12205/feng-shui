# Feng Shui

A calendar and to-do app for days that don't go to plan. Times can be rough, blocks can be undecided, and when something runs late the rest of your day moves with it.

## How the day bends

Every block has a rule for what happens when something before it runs late:

- **Move it later** keeps its length and slides along.
- **Keep it where it is** never moves. Whatever runs into it shrinks to fit, or jumps past it.
- **Ask me** pops up a choice: move it, shorten it, or leave it overlapping.

A free gap soaks up lateness, so the cascade stops there.

## Platforms

Each platform is its own native app, tuned for that platform. They share one set of rules and design tokens.

| Folder | Platform | Stack | Status |
|---|---|---|---|
| `web/` | Browser, installable on phones (PWA) | TypeScript, Vite | v1 |
| `windows/` | Windows | C#, WinUI 3 | planned |
| `android/` | Android | Kotlin, Jetpack Compose | planned |
| `linux/` | Linux | C++, Qt Quick, follows the Omarchy theme | planned |
| | iOS, macOS | Swift, SwiftUI | later |

`shared/` holds what every app must agree on:

- `shift-cases.json`: the late-running rules as test cases. Every platform's port must pass them.
- `tokens.json`: themes and default categories.

## Web

```sh
cd web
npm install
npm run dev     # http://localhost:5173, also on your LAN for phone testing
npm test        # shared rule cases
npm run build
```

Data is stored in the browser for now. Sync across devices (Supabase and Google sign-in) is next.

## Roadmap

1. Core web app: day, week, month and year views, flexible blocks, now-line, quick actions, task pool, themes. **Done.**
2. Sync with Supabase and Google sign-in.
3. Templates, and copying past days.
4. Reminders, planned-vs-actual stats, Google and Apple calendar import.
5. Native Windows, Android and Linux apps, then iOS and macOS.
