"""Edit marks on the Workflow page (wf-edit-marks v1).

The Workflow page now remembers WHEN an older line was edited and WHICH text was added:
  * a block can carry  data-te="HH:MM"  (the time of its last edit) and, when that edit was made on a different day from the page's date,
    data-te-d="DD/MM"  (the date, shown in the gutter instead of the time);
  * text added to an older line is wrapped in  <ins class="wf-ed" data-e="HH:MM">...</ins>  so hovering the edit time in the gutter can underline exactly what changed.
features/workflow/router.py's sanitiser keeps only the tags and attributes on its allowlist, so without this module the page would lose all of that the moment it saved.
This module adds them to that allowlist when the app starts (nothing else about the sanitiser changes; the class prefix rule still applies, "wf-ed" passes it).
It defines no routes.
"""
from fastapi import APIRouter

router = APIRouter(prefix="/api", tags=["wf_edit_marks"])

_BLOCKS = ("div", "p", "ul", "ol", "table", "pre", "blockquote", "h3", "h4")


def install():
    from features.workflow import router as wr
    wr._ALLOWED_TAGS.add("ins")
    wr._ALLOWED_ATTRS.setdefault("ins", set()).add("data-e")
    for tag in _BLOCKS:
        wr._ALLOWED_ATTRS.setdefault(tag, set()).update({"data-te", "data-te-d"})


install()
