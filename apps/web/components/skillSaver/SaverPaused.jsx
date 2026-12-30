import React from "react";

// Under the Skill Saver pages' masthead while an admin has the programme turned off (Admin › Financial settings): no discount
// is being given and no course carries the badge, so the pages say so rather than promise one. The site's one notice look.
export default function SaverPaused() {
  return (
    <div className="container layout-pt-md">
      <p className="rt-acc__notice -warn" role="status">
        Skill Saver is paused at the moment, so no Skill Saver discounts are being given. Levels you have reached are kept.
      </p>
    </div>
  );
}
