#!/bin/sh
# Make worker/Node-loadable copies of the production model (self.BaseOdds). cand.js (CandOdds) is edited by hand.
cd "$(dirname "$0")/../.."
sed -e 's/^const SquaresOdds = (() => {/self.BaseOdds = (() => {/' -e 's/module.exports = SquaresOdds;/module.exports = self.BaseOdds;/' src/odds.js > tools/odds/base.js
