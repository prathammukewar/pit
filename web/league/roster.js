// Who plays in the league. The page and the runner both read this, and each
// bot's code sits next door in bots/<id>.js, in the same form the bot lab uses.

export const ROSTER = [
  { id: 'nothing', name: 'do nothing', family: 'baseline', idea: 'never trades' },
  { id: 'coin', name: 'coin flip', family: 'baseline', idea: 'buys or sells at random' },
  { id: 'fixed', name: 'fixed spread', family: 'quoting', idea: 'the same distance from the mid, always' },
  { id: 'skew', name: 'inventory skew', family: 'quoting', idea: 'slides its quotes against its position' },
  {
    id: 'avellaneda-stoikov',
    name: 'Avellaneda-Stoikov',
    family: 'quoting',
    idea: 'the 2008 closed form for spread and skew',
    source: { text: 'Avellaneda and Stoikov, 2008', url: 'https://doi.org/10.1080/14697680701381228' },
  },
  {
    id: 'glft',
    name: 'GLFT',
    family: 'quoting',
    idea: 'the same problem with a hard position limit and no closing bell',
    source: { text: 'Guéant, Lehalle and Fernandez-Tapia, 2013', url: 'https://arxiv.org/abs/1105.3115' },
  },
  { id: 'touch', name: 'join the touch', family: 'queue', idea: 'sits at the best bid and ask' },
  { id: 'step-in-front', name: 'step in front', family: 'queue', idea: 'betters a wide spread by one tick' },
  {
    id: 'micro-price',
    name: 'micro-price',
    family: 'quoting',
    idea: 'quotes around a mid weighted by resting size',
    source: { text: 'after Stoikov, 2018', url: 'https://doi.org/10.1080/14697688.2018.1489139' },
  },
  {
    id: 'momentum',
    name: 'momentum',
    family: 'direction',
    idea: 'chases a move that already happened',
    source: { text: 'after Moskowitz, Ooi and Pedersen, 2012', url: 'https://doi.org/10.1016/j.jfineco.2011.11.003' },
  },
  { id: 'mean-reversion', name: 'mean reversion', family: 'direction', idea: 'bets a stray price comes back' },
  {
    id: 'order-flow',
    name: 'order flow',
    family: 'direction',
    idea: 'buys when buyers are in a hurry',
    source: { text: 'after Cont, Kukanov and Stoikov, 2014', url: 'https://arxiv.org/abs/1011.6402' },
  },
  { id: 'follow', name: 'follow the alarm', family: 'direction', idea: 'copies whoever set off the detector' },
  { id: 'brake', name: 'quote until the alarm', family: 'quoting', idea: 'skews, and steps away when the detector fires' },
];
