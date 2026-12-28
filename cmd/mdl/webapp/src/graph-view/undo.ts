/**
 * Undo functionality
 * at every change in the document, Undo can save a new version
 * so the user can "undo" and "redo" changes by reverting to an
 * older version of the document
 */

export class Undo<Doc> {
	private readonly versions: Doc[] = [];
	private pos: number = 0;
	private lastSavedPos: number = 0;
	private readonly exportDoc: () => Doc;
	private readonly importDoc: (d: Doc) => void;
	private tmpPreviousState: Doc | null = null;
	// pendingSave saves the changes collected since beforeChange once no
	// change came for 300 ms.
	private pendingSave: ReturnType<typeof setTimeout> | undefined;
	// lasting says that begin started a change that end or drop finishes: the
	// delay does not save it meanwhile.
	private lasting = false;

	constructor(id: string, exportDoc: () => Doc, importDoc: (d: Doc) => void) {
		this.exportDoc = exportDoc;
		this.importDoc = importDoc;
	}

	// change saves the document as a new version once no other change came
	// for 300 ms; beforeChange must have been called first.
	change() {
		if (this.lasting) return;
		clearTimeout(this.pendingSave);
		this.pendingSave = setTimeout(() => this.saveNow(), 300);
	}

	/**
	 * begin starts a change that lasts until end or drop, such as a drag, and
	 * is one version however long it takes. The changes made before it are
	 * saved first, as a version of their own.
	 */
	begin() {
		if (this.tmpPreviousState) this.saveNow();
		this.beforeChange();
		this.lasting = true;
	}

	/** end saves the change begin started, unless it left the document as it was. */
	end() {
		if (JSON.stringify(this.exportDoc()) === JSON.stringify(this.tmpPreviousState)) {
			this.drop();
			return;
		}
		this.saveNow();
	}

	/**
	 * drop forgets the change begin started, once the document is back as it
	 * was: it leaves no version to undo and does not make the document changed.
	 */
	drop() {
		this.tmpPreviousState = null;
		this.lasting = false;
	}

	// Store the state previous to the changes collected in the debounce period
	beforeChange() {
		if (!this.tmpPreviousState) {
			this.tmpPreviousState = this.deepClone(this.exportDoc());
		}
	}

	length() {
		return this.versions.length;
	}

	currentState() {
		return this.deepClone(this.versions[this.pos - 1]);
	}

	private saveNow() {
		if (!this.tmpPreviousState) {
			throw Error("undo.change() was called without previously calling undo.beforeChange()!");
		}
		
		clearTimeout(this.pendingSave);
		this.lasting = false;
		this.versions[this.pos] = this.deepClone(this.exportDoc());
		this.versions[this.pos - 1] = this.tmpPreviousState;
		this.tmpPreviousState = null;
		this.pos += 1;
		
		// Remove anything that might be on top of this version
		this.versions.splice(this.pos);
	}

	private deepClone(doc: Doc): Doc {
		// Use modern structuredClone if available, fallback to JSON
		if (typeof structuredClone !== 'undefined') {
			return structuredClone(doc);
		}
		return JSON.parse(JSON.stringify(doc));
	}

	undo() {
		if (this.pos < 2) return;
		this.pos -= 1;
		const doc = this.versions[this.pos - 1];
		this.importDoc(this.deepClone(doc));
	}

	redo() {
		if (this.pos > this.versions.length - 1) return;
		const doc = this.versions[this.pos];
		this.importDoc(this.deepClone(doc));
		this.pos += 1;
	}

	changed() {
		return this.pos !== this.lastSavedPos;
	}

	setSaved() {
		this.lastSavedPos = this.pos;
	}
}
