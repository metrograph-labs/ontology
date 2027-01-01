# Roadmap

This file is the plan of ontology. The Status page of the site reads it, and the tracker of the project mirrors it.

| ID | Item | Status | Summary |
| --- | --- | --- | --- |
| R1 | The first package | done | The package is on npm, and the home page is a live demo. The reader selects a sample add-on, sees the graph of kinds and relations and the generated stores, and checks the conditions of a claim. |
| R2 | The work-items package | active | The package `@mark1russell7/work-items` reads the items of a backlog from any store. It gives their progress, forecast and impact, as plain functions and as procedures. The first release on npm comes after the merge. After the release, the first user replaces its own copy with the package. |
| R3 | A speed gate for the work-items package | later | A benchmark with `@mark1russell7/rigor-bench` measures the backlog, the tree, the forecast and the impact of a large sample backlog. CI compares each pull request with main, and a slower result stops the merge. |
