# Keyboard shortcuts

| Keys                       | Action                                                   |
| -------------------------- | -------------------------------------------------------- |
| F1                         | Open or close help                                       |
| Escape                     | Close help, or the open dialog                           |
| Tab, Shift+Tab in a dialog | Move between its controls; the focus stays inside        |
| Left, Right on a tab       | The previous or next open object; in Help, the other tab |
| Ctrl+S                     | Save                                                     |
| Ctrl+O                     | Open a file                                              |
| Ctrl+Z                     | Undo                                                     |
| Ctrl+Shift+Z, Ctrl+Y       | Redo                                                     |
| Ctrl+Space                 | Completion                                               |
| Ctrl+F                     | Find in the editor                                       |
| Ctrl+Shift+M               | Show the diagnostics panel of the editor                 |
| F8                         | Go to the next diagnostic                                |
| Ctrl+/                     | Toggle a line comment (`%`)                              |
| Tab, Shift+Tab             | Indent, unindent                                         |
| Escape, then Tab           | Leave the editor with the keyboard                       |
| Up, Down on the console    | Change the console's height (its top edge)               |
| Up, Down on the divider    | Move the divider between canvas and text                 |

## On the canvas

Click the canvas, or reach it with Tab, to give it the keyboard.

| Keys                  | Action                                                                          |
| --------------------- | ------------------------------------------------------------------------------- |
| V                     | The Select tool                                                                 |
| 1, 2, …               | The drawing tools after Select and Pan, in the order of the toolbar             |
| Enter                 | With a vertex tool: add an element. With a hyperedge tool: finish the hyperedge |
| L                     | Link the two selected elements, in the order they were selected                 |
| ] and [               | Select the next or the previous element; with Shift, add it to the selection    |
| Ctrl+A                | Select all elements                                                             |
| Arrow keys            | Move the selection by one grid step; with Shift, by one unit                    |
| Delete, Backspace     | Delete the selection                                                            |
| F2                    | Rename the selected element                                                     |
| P                     | Make the selected elements ports, or stop them being ports                      |
| Ctrl+D                | Duplicate the selection                                                         |
| Ctrl+C, Ctrl+V        | Copy and paste, also between blocks of the same problem                         |
| F                     | Fit the drawing in the view                                                     |
| + and -               | Zoom in and out                                                                 |
| Left and right arrows | With a painted witness: the previous or the next witness                        |
| Escape                | Cancel a link or a form; back to the Select tool; clear the selection           |
| Ctrl+Z, Ctrl+Shift+Z  | Undo and redo (also Ctrl+Y), in the one history that canvas and text share      |

The [fact table](canvas.md#the-fact-table) does everything the canvas does with Tab, Enter and
the arrow keys alone.

On macOS, use Cmd in place of Ctrl. Every panel can be reached with Tab; buttons and table cells
respond to Enter and Space. Inside the text editor Tab indents once you have clicked or typed in it; when you reach the
editor with Tab, the next Tab moves on. Escape, then Tab, always leaves it.

## On the composite canvas

Click the canvas, or reach it with Tab, to give it the keyboard.

| Keys                 | Action                                                       |
| -------------------- | ------------------------------------------------------------ |
| ] and [              | Select the next or the previous box                          |
| Enter                | Open the selected box                                        |
| F2                   | Rename the selected instance, or the selected port           |
| Ctrl+C, Ctrl+V       | Copy the selected box, and paste it as a new instance        |
| Ctrl+D               | Duplicate the selected box                                   |
| Arrow keys           | Move the selected box by one grid step                       |
| Delete, Backspace    | Remove the selected box, glue or exposure                    |
| Escape               | Clear the selection                                          |
| + and -, F           | Zoom in and out; fit the drawing in the view                 |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo (also Ctrl+Y), one history for canvas and text |

Placing an instance and wiring two pins also work from the toolbar: **Place** with a gadget, and
**Connect** with a pin and a pin or a port.
