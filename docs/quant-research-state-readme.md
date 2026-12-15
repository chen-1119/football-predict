# Football quantitative research state

This branch stores data and research state only. Executable code is loaded from
the reviewed main branch; nothing on this branch is executed by the workflow.

The research loop retrieves OpenLigaDB observations, trains a versioned research
baseline, freezes prospective probabilities, and evaluates later candidates on
their fixed future evaluation windows. A completed run may train, wait for
evidence, retain a model, adopt a research candidate, or perform no training.
It does not update the production model registry, official recommendations or
the production deployment.

Data: [OpenLigaDB](https://www.openligadb.de), licensed under
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The normalized source database on this branch is also distributed under
ODbL 1.0; see DATA_LICENSE.md. Source observations are community-maintained,
not official Sporttery settlement evidence.

Paths:

- source/cache.json: polling, coverage and retry state.
- source/snapshot.json and source/receipts/: normalized source projections.
- learning/state.json: current research version, frozen forecasts and labels.
- learning/models/: immutable model parameters.
- learning/cycles/: immutable research event history.
- run-status.json: the most recent prepared run summary and workflow URL.

Original HTTP response hashes and actual reception clocks are retained in the
projection receipts. Original response bodies, image fields and credentials
are not published here. A projection hash identifies the selected model data,
not the original transport bytes.

The branch commit and a successful publication step prove durable persistence;
a prepared run-status.json alone does not prove that a push succeeded.
