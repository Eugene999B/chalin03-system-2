// Small, consistent line icons for account actions. Text remains the action's
// accessible name; the icons are decorative.
export default function SidebarAccountIcon({name}){
 const shapes={
  shield:<><path d="M12 3 4.5 6v5.5c0 4.4 3 7.6 7.5 9.5 4.5-1.9 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/></>,
  devices:<><rect x="4" y="4" width="11" height="15" rx="2"/><path d="M7.5 7h4M8.5 16h2"/><rect x="13" y="10" width="7" height="11" rx="1.5"/><path d="M15.5 18.5h2"/></>,
  install:<><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M12 7v7m-3-3 3 3 3-3M9 17h6"/></>,
  installed:<><rect x="5" y="4" width="14" height="16" rx="2"/><path d="m8.5 12 2.5 2.5 4.5-5"/></>,
  logout:<><path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M9 12h11m-4-4 4 4-4 4"/></>,
  right:<path d="m9 6 6 6-6 6"/>,
  up:<path d="m6 15 6-6 6 6"/>,
  down:<path d="m6 9 6 6 6-6"/>,
 };
 return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}
