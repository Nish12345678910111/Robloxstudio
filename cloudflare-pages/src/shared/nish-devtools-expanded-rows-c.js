const defineRows = (category, workspace, source) => source.trim().split(/\r?\n/).filter(Boolean).map(line => {
  const [slug, title, description] = line.split("|");
  return { slug, title, description, category, workspace };
});

export const EXPANDED_ROWS_C = Object.freeze([
  ...defineRows("Games & Fun", "game", `
reaction-time-challenge|Reaction Time Challenge|Tap the target as soon as it changes color and compare your local reaction times.
memory-grid-game|Memory Grid Memory Game|Watch a short tile sequence and repeat it on an interactive grid.
number-guessing-game|Number Guessing Game|Guess a randomly selected number with higher-or-lower hints and a limited turn counter.
dice-tabletop-roller|Dice Tabletop Roller|Roll configurable virtual dice and keep a local tally for board games.
coin-flip-streak-game|Coin Flip Streak Challenge|Flip a virtual coin, track a streak, and compare heads and tails counts.
color-match-challenge|Color Match Challenge|Match a target color by adjusting RGB sliders in a timed local mini-game.
typing-speed-challenge|Typing Speed Challenge|Type a short prompt and measure local words per minute and accuracy.
rock-paper-scissors-game|Rock Paper Scissors|Play a quick best-of series against a randomized local opponent.
quick-math-drill|Quick Math Drill|Solve randomly generated arithmetic questions against a short timer.
random-team-splitter|Random Team Splitter|Split a participant list into balanced teams with a visual randomized draw.
bingo-card-generator|Printable Bingo Card Generator|Generate a shuffled 5 by 5 bingo card from a local word list and print it.
secret-santa-draw|Secret Santa Pairing Tool|Shuffle participant names into a no-self-match gift exchange draw on this device.
word-scramble-game|Word Scramble Game|Unscramble a random word from a small built-in vocabulary set.
number-sequence-game|Number Sequence Challenge|Continue a generated number pattern and receive immediate local feedback.
pattern-memory-game|Pattern Memory Challenge|Repeat increasingly long color patterns with button controls and score tracking.
`),
  ...defineRows("Planning & Productivity", "planner", `
daily-planner-board|Daily Planner Board|Arrange priorities, appointments, and notes into a simple local day plan.
weekly-study-timetable|Weekly Study Timetable|Allocate subjects to days and time blocks in a printable weekly study grid.
habit-streak-tracker|Habit Streak Tracker|Check off daily habits in a locally saved seven-day progress board.
eisenhower-priority-matrix|Eisenhower Priority Matrix|Sort tasks into urgent, schedule, delegate, and remove quadrants.
checklist-builder|Interactive Checklist Builder|Create a task list, mark items complete, and save a browser-local checklist.
meeting-agenda-planner|Meeting Agenda Planner|Split the meeting duration across supplied agenda items and show each item's time offsets.
project-milestone-map|Project Milestone Planner|Create an ordered milestone list with optional due dates and owners.
mini-gantt-planner|Mini Gantt Schedule Planner|Schedule named tasks sequentially from supplied durations and an optional project start date.
time-block-planner|Time Block Day Planner|Assign activities to flexible time blocks and check for overlaps.
meal-plan-builder|Weekly Meal Plan Builder|Plan meals for a week and organize an optional local shopping list.
workout-week-planner|Workout Week Planner|Arrange movement sessions and rest days in a simple seven-day schedule.
travel-itinerary-planner|Travel Itinerary Planner|Arrange travel stops, times, addresses, and notes into a day-by-day itinerary.
packing-list-planner|Trip Packing List Planner|Build a categorized packing list and mark items as packed on this device.
monthly-budget-planner|Monthly Budget Planner|Compare planned income and expense categories in a local monthly budget view.
shift-roster-planner|Shift Roster Planner|Assign people to dates and shift blocks and flag unfilled schedule slots.
`),
  ...defineRows("Device Tools", "device", `
screen-resolution-inspector|Screen Resolution Inspector|Read the browser screen dimensions, pixel ratio, orientation, and available display area.
viewport-size-monitor|Responsive Viewport Size Monitor|Watch the current viewport dimensions and preview common breakpoints locally.
touch-gesture-tester|Touch Gesture Tester|Practice tap, swipe, and pinch gestures on an interactive browser test pad.
pointer-input-tester|Pointer Input Tester|Inspect pointer type, pressure, coordinates, and button state while interacting with a test surface.
browser-device-capabilities|Browser Device Capabilities|Review local browser support for media, canvas, storage, and common device APIs.
`),
]);
