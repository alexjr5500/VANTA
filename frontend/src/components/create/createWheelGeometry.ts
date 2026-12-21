// One shared coordinate system keeps the visible wheel and decorative reveal
// aligned with the existing 52px floating trigger, not the bottom navigation.
export const CREATE_WHEEL_SIZE = 234;
export const CREATE_TRIGGER_SIZE = 52;
export const CREATE_OPTION_SIZE = 70;
export const CREATE_WHEEL_ORIGIN = { x: CREATE_WHEEL_SIZE - CREATE_TRIGGER_SIZE / 2, y: CREATE_WHEEL_SIZE - CREATE_TRIGGER_SIZE / 2 };
export const CREATE_WHEEL_RADIUS = 172;

// Four evenly spaced positions on an upper-left quarter wheel. Leave a small
// angle at each end so neither mobile screen edge is crowded.
export const CREATE_WHEEL_SLOTS = Array.from({ length: 4 }, (_, index) => {
  const angle = (5 + index * 80 / 3) * Math.PI / 180;
  return {
    x: CREATE_WHEEL_ORIGIN.x - CREATE_WHEEL_RADIUS * Math.sin(angle),
    y: CREATE_WHEEL_ORIGIN.y - CREATE_WHEEL_RADIUS * Math.cos(angle),
  };
});
