# Scripts

Run from `backend/` with `DATABASE_URL` set. Each script explains its options at the top of the file.

| Script | What it does |
|---|---|
| `seed.py` | Adds the shared skill and team-role lists and the demo accounts (`--no-demo-users` for lists only). |
| `make_demo_data.py` | Creates N students with random complete profiles and one project with its class list; `--full` makes it ready for team generation. |
| `make_demo_day.py` | Creates the demo projects A (open), B (locked) and C (locked, with a draft). |
| `demo_lock.py` | Creates a project whose lock date is a few minutes away, to show the lock job. |
| `bench_engine.py` | Benchmarks the team-formation engine on synthetic students. |
| `delete_project_data.py` | Deletes a finished project's data, and the students who are on no other project. |
