// This module makes the pages of the mdl tool embed the Inter font and its
// license in every diagram they draw, so that the SVG files they save show
// text with the font it was measured with. Pages import it for this effect.
// The embeddable viewer does not: it draws with the fonts of its host page.

import fontLicense from "@fontsource/inter/LICENSE?raw";

import fontFaces from "./fonts.css?inline";
import {embedDiagramFont} from "./graph-view/defs";

embedDiagramFont(fontFaces, fontLicense);
