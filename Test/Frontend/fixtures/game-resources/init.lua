local Dora = require("Dora")
local node = Dora.Node()
local counter = Dora.Label("sarasa-mono-sc-regular", 28)
if counter then
	counter.text = "Game resources fixture"
	node:addChild(counter)
end
Dora.Director.entry:addChild(node)

local tick = 0
node:schedule(function()
	tick = tick + 1
	if tick % 30 == 0 then
		if counter then counter.text = "Game resources fixture · " .. tick end
		print("issue12-tick-" .. tick)
	end
	return false
end)
