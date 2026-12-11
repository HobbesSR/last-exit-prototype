// Whether a modal dialog has the page (#1778). Page-level shortcuts and held movement keys check this
// before acting, so the keyboard operates the dialog (the notices modal among them) and the scene
// underneath stays still. The one definition every page shares.

/** Whether a modal dialog is open over the page. */
export const modalOpen = () => !!document.querySelector('dialog:modal');
