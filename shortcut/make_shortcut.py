"""Build the "Who's That?" iPhone Shortcut.

Take Screenshot -> Extract Text from Image -> URL Encode -> Open URLs <page>#ocr=<text>

Usage: python3 make_shortcut.py PAGE_URL OUTPUT.shortcut
The output is unsigned; sign it with:
    shortcuts sign --mode anyone --input OUTPUT.shortcut --output "Who's That.shortcut"
"""

import plistlib
import sys
import uuid


def new_id() -> str:
    """Return a fresh action UUID in the upper-case form Shortcuts uses."""

    return str(uuid.uuid4()).upper()


def output_of(name: str, action_id: str) -> dict:
    """Return a reference to an earlier action's output (a "magic variable")."""

    return {"OutputName": name, "OutputUUID": action_id, "Type": "ActionOutput"}


def text_with(prefix: str, name: str, action_id: str) -> dict:
    """Return a text parameter made of `prefix` followed by an action's output."""

    return {
        "Value": {
            "string": prefix + "\ufffc",
            "attachmentsByRange": {f"{{{len(prefix.encode('utf-16-le')) // 2}, 1}}": output_of(name, action_id)},
        },
        "WFSerializationType": "WFTextTokenString",
    }


def build(page_url: str) -> dict:
    """Return the Shortcut's workflow dictionary."""

    shot, text, encoded, opener = new_id(), new_id(), new_id(), new_id()
    actions = [
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.takescreenshot",
            "WFWorkflowActionParameters": {"UUID": shot},
        },
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.extracttextfromimage",
            "WFWorkflowActionParameters": {
                "UUID": text,
                "WFImage": {"Value": output_of("Screenshot", shot), "WFSerializationType": "WFTextTokenAttachment"},
            },
        },
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.urlencode",
            "WFWorkflowActionParameters": {
                "UUID": encoded,
                "WFEncodeMode": "Encode",
                "WFInput": text_with("", "Text from Image", text),
            },
        },
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.openurl",
            "WFWorkflowActionParameters": {
                "UUID": opener,
                "WFInput": text_with(page_url.split("#")[0] + "#ocr=", "URL Encoded Text", encoded),
            },
        },
    ]
    return {
        "WFWorkflowActions": actions,
        "WFWorkflowClientVersion": "2607.0.3",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59511, "WFWorkflowIconStartColor": 4251333119},
        "WFWorkflowImportQuestions": [],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
        "WFQuickActionSurfaces": [],
    }


def main() -> None:
    """Write the unsigned Shortcut file."""

    page_url, out = sys.argv[1], sys.argv[2]
    with open(out, "wb") as f:
        plistlib.dump(build(page_url), f, fmt=plistlib.FMT_BINARY)


if __name__ == "__main__":
    main()
