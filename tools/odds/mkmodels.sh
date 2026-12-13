#!/bin/sh
# Make worker-loadable copies of the production model (BaseOdds). cand.js (CandOdds) is edited by hand.
cd "$(dirname "$0")/../.."
sed 's/^const SquaresOdds = (() => {/self.BaseOdds = (() => {/' src/odds.js > tools/odds/base.js
