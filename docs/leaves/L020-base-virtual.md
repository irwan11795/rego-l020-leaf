# L020-base-virtual

Virtual over base documents: base data and rules under one path, merged.

Where base data and rules share a path, the document at that path is the two
merged. Objects combine key by key, recursively, at every depth; where the two
sides cannot both stand — a key held by a non-object on either side — the base
document's value stands, as OPA reads its store over the virtual documents.

A ref walks the merged document: a ground segment descends into the child node
and the base child together, an unbound segment ranges over the keys of either
side once, and a ref that stops at a node yields the merged document there. An
object rule set answers one ground key alone, merged over the base child and
any child node's document, so a conflict on another key raises nothing there.
A rule whose value is undefined leaves the base document standing, and an empty
package over base data is the base data.

Refs with no base document to merge are the evaluation core's, unchanged, and a
`with` mock of a data document replaces its subtree whole: the merged walk
stands aside inside the mock so no real key leaks through it.

Registers the `merge` hook: `merge(base, node, ctx)` is the merged document at
`node` over the base document `base`.
