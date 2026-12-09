import { createContext, useContext, type ReactNode } from 'react';
import { ForestIcon, type ForestKind } from './forest-icons';

type MarkProps = { still?: boolean; className?: string };
export type TurnActivityPicker = (seed: number) => {
  present: string;
  past: string;
  renderMark: (props: MarkProps) => ReactNode;
};

// The word for "working", picked per turn like the terminal's spinner ("Crunching… 13s", then "Sautéed for 45s").
// Canopy's own list, all trees and forest, each with the forest icon that acts it out (grouped by icon). One per
// turn, so it never flickers mid-turn: the same turn always gets the same word (seeded by the turn), live and in history.
const VERBS: [string, string, ForestKind][] = [
  ['Sprouting', 'Sprouted', 'sprout'], ['Germinating', 'Germinated', 'sprout'], ['Unfurling', 'Unfurled', 'sprout'],
  ['Budding', 'Budded', 'sprout'], ['Sowing', 'Sowed', 'sprout'], ['Leafing out', 'Leafed out', 'sprout'],
  ['Greening', 'Greened', 'sprout'], ['Seeding', 'Seeded', 'sprout'], ['Reseeding', 'Reseeded', 'sprout'],
  ['Repotting', 'Repotted', 'sprout'], ['Seeding the meadow', 'Seeded the meadow', 'sprout'],
  ['Scattering seeds', 'Scattered seeds', 'sprout'], ['Thawing', 'Thawed', 'sprout'],
  ['Budding out', 'Budded out', 'sprout'], ['Fern-gazing', 'Fern-gazed', 'sprout'],
  ['Unrolling fiddleheads', 'Unrolled fiddleheads', 'sprout'],
  ['Leafing through', 'Leafed through', 'leaf'], ['Rustling', 'Rustled', 'leaf'], ['Swaying', 'Swayed', 'leaf'],
  ['Raking leaves', 'Raked leaves', 'leaf'], ['Basking in dappled light', 'Basked in dappled light', 'leaf'],
  ['Dappling', 'Dappled', 'leaf'], ['Whispering', 'Whispered', 'leaf'], ['Murmuring', 'Murmured', 'leaf'],
  ['Fluttering', 'Fluttered', 'leaf'], ['Leaf-peeping', 'Leaf-peeped', 'leaf'],
  ['Turning gold', 'Turned gold', 'leaf'], ['Changing color', 'Changed color', 'leaf'],
  ['Branching out', 'Branched out', 'tree'], ['Taking root', 'Took root', 'tree'], ['Ripening', 'Ripened', 'tree'],
  ['Rooting around', 'Rooted around', 'tree'], ['Growing rings', 'Grew rings', 'tree'],
  ['Tapping the maples', 'Tapped the maples', 'tree'], ['Tapping sap', 'Tapped sap', 'tree'],
  ['Boiling sap', 'Boiled sap', 'tree'], ['Sugaring', 'Sugared', 'tree'], ['Fruiting', 'Fruited', 'tree'],
  ['Creaking', 'Creaked', 'tree'], ['Shedding bark', 'Shed bark', 'tree'],
  ['Wintering over', 'Wintered over', 'tree'], ['Spreading roots', 'Spread roots', 'tree'],
  ['Deepening roots', 'Deepened roots', 'tree'], ['Reaching skyward', 'Reached skyward', 'tree'],
  ['Thickening the trunk', 'Thickened the trunk', 'tree'], ['Adding a ring', 'Added a ring', 'tree'],
  ['Knotting', 'Knotted', 'tree'], ['Gnarling', 'Gnarled', 'tree'],
  ['Networking the roots', 'Networked the roots', 'tree'], ['Trading nutrients', 'Traded nutrients', 'tree'],
  ['Canopying', 'Canopied', 'tree'], ['Shading', 'Shaded', 'tree'], ['Sheltering', 'Sheltered', 'tree'],
  ['Counting rings', 'Counted rings', 'tree'], ['Reading the bark', 'Read the bark', 'tree'],
  ['Tree-hugging', 'Tree-hugged', 'tree'],
  ['Foraging', 'Foraged', 'forest'], ['Wandering the woods', 'Wandered the woods', 'forest'],
  ['Gathering moss', 'Gathered moss', 'forest'], ['Thinning the stand', 'Thinned the stand', 'forest'],
  ['Roaming the grove', 'Roamed the grove', 'forest'],
  ['Exploring the understory', 'Explored the understory', 'forest'], ['Picking berries', 'Picked berries', 'forest'],
  ['Hunting mushrooms', 'Hunted mushrooms', 'forest'], ['Spreading spores', 'Spread spores', 'forest'],
  ['Overgrowing', 'Overgrew', 'forest'], ['Rewilding', 'Rewilded', 'forest'],
  ['Reforesting', 'Reforested', 'forest'], ['Afforesting', 'Afforested', 'forest'],
  ['Underplanting', 'Underplanted', 'forest'], ['Mossing over', 'Mossed over', 'forest'],
  ['Forest bathing', 'Forest bathed', 'forest'], ['Wandering the thicket', 'Wandered the thicket', 'forest'],
  ['Blossoming', 'Blossomed', 'flower'], ['Grafting', 'Grafted', 'flower'], ['Pollinating', 'Pollinated', 'flower'],
  ['Flowering', 'Flowered', 'flower'], ['Espaliering', 'Espaliered', 'flower'], ['Twining', 'Twined', 'flower'],
  ['Climbing the trellis', 'Climbed the trellis', 'flower'], ['Vining', 'Vined', 'flower'],
  ['Creeping', 'Crept', 'flower'],
  ['Composting', 'Composted', 'shovel'], ['Pruning', 'Pruned', 'shovel'], ['Mulching', 'Mulched', 'shovel'],
  ['Planting', 'Planted', 'shovel'], ['Tending', 'Tended', 'shovel'], ['Transplanting', 'Transplanted', 'shovel'],
  ['Watering', 'Watered', 'shovel'], ['Weeding', 'Weeded', 'shovel'], ['Hedging', 'Hedged', 'shovel'],
  ['Coppicing', 'Coppiced', 'shovel'], ['Pollarding', 'Pollarded', 'shovel'],
  ['Feeding the soil', 'Fed the soil', 'shovel'], ['Tilling', 'Tilled', 'shovel'], ['Aerating', 'Aerated', 'shovel'],
  ['Turning the compost', 'Turned the compost', 'shovel'],
  ['Whittling', 'Whittled', 'axe'], ['Building a treehouse', 'Built a treehouse', 'axe'],
  ['Chopping kindling', 'Chopped kindling', 'axe'], ['Stacking firewood', 'Stacked firewood', 'axe'],
  ['Splitting logs', 'Split logs', 'axe'], ['Sawing', 'Sawed', 'axe'], ['Carving', 'Carved', 'axe'],
  ['Sanding', 'Sanded', 'axe'], ['Seasoning the timber', 'Seasoned the timber', 'axe'],
  ['Nursing a log', 'Nursed a log', 'axe'], ['Hollowing', 'Hollowed', 'axe'],
  ['Gathering acorns', 'Gathered acorns', 'acorn'], ['Collecting pinecones', 'Collected pinecones', 'acorn'],
  ['Gathering chestnuts', 'Gathered chestnuts', 'acorn'], ['Squirreling away', 'Squirreled away', 'acorn'],
  ['Stashing acorns', 'Stashed acorns', 'acorn'],
  ['Climbing', 'Climbed', 'squirrel'], ['Scaling the trunk', 'Scaled the trunk', 'squirrel'],
  ['Shimmying up', 'Shimmied up', 'squirrel'], ['Burrowing', 'Burrowed', 'squirrel'],
  ['Nesting', 'Nested', 'bird'], ['Perching', 'Perched', 'bird'], ['Birdwatching', 'Birdwatched', 'bird'],
  ['Bushwhacking', 'Bushwhacked', 'trail'], ['Trailblazing', 'Trailblazed', 'trail'],
  ['Clearing a path', 'Cleared a path', 'trail'], ['Blazing a trail', 'Blazed a trail', 'trail'],
  ['Hiking', 'Hiked', 'trail'], ['Rambling', 'Rambled', 'trail'],
  ['Tracking deer trails', 'Tracked deer trails', 'trail'], ['Following the creek', 'Followed the creek', 'trail'],
  ['Crossing the brook', 'Crossed the brook', 'trail'],
  ['Kindling a campfire', 'Kindled a campfire', 'campfire'],
  ['Toasting marshmallows', 'Toasted marshmallows', 'campfire'],
  ['Camping out', 'Camped out', 'camp'], ['Pitching a tent', 'Pitched a tent', 'camp'],
  ['Stargazing through the leaves', 'Stargazed through the leaves', 'camp'],
  ['Photosynthesizing', 'Photosynthesized', 'sun'], ['Soaking up sun', 'Soaked up sun', 'sun'],
  ['Stretching toward the sun', 'Stretched toward the sun', 'sun'],
  ['Drinking the rain', 'Drank the rain', 'rain'], ['Weathering the storm', 'Weathered the storm', 'rain'],
  ['Catching the breeze', 'Caught the breeze', 'wind'], ['Bending in the wind', 'Bent in the wind', 'wind'],
];
export const forestActivity: TurnActivityPicker = seed => {
  const [present, past, kind] = VERBS[seed % VERBS.length];
  return { present, past, renderMark: props => <ForestIcon kind={kind} {...props} /> };
};

export const TurnActivityContext = createContext(forestActivity);

export function useTurnActivity(key: string, startedAt: number) {
  const pick = useContext(TurnActivityContext);
  const seed = `${key}:${startedAt}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return pick(Math.abs(hash));
}
