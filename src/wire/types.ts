// Canonical wire types for the asciichem-model v1 JSON form.
// Vendored from asciichem-model schemas/v1/types (tag main) —
// regenerate with scripts/update-model-types.sh, never edit by hand.
export interface Adduct {
  readonly type: "adduct";
  readonly components: Molecule[];
}

export interface Atom {
  readonly type: "atom";
  readonly element: string;
  readonly isotope?: string;
  readonly atomicNumber?: string;
  readonly charge?: string;
  readonly subscript?: string;
  readonly oxidationState?: string;
  readonly lonePairs?: number;
  readonly radicalElectrons?: number;
  readonly ringClosures?: string;
  readonly aromatic?: boolean;
  readonly hydrogens?: number;
  readonly chirality?: "TH1" | "TH2";
  readonly atomMap?: string;
}

export interface Bond {
  readonly type: "bond";
  readonly kind?: "single" | "double" | "triple" | "quadruple" | "wedge" | "hash" | "dative" | "wavy" | "aromatic";
  readonly direction?: "up" | "down";
}

export interface Calculation {
  readonly type: "calculation";
  readonly method?: string;
  readonly basis?: string;
  readonly properties?: {
    title: string;
    value: string;
    units?: string;
    dictRef?: string;
    convention?: string;
  }[];
}

export interface Cell {
  readonly type: "cell";
  readonly left: Molecule[];
  readonly right: Molecule[];
}

export interface Crystal {
  readonly type: "crystal";
  readonly name?: string;
  readonly a?: number;
  readonly b?: number;
  readonly c?: number;
  readonly alpha?: number;
  readonly beta?: number;
  readonly gamma?: number;
  readonly spacegroup?: string;
  readonly atoms?: Atom[];
}

export interface ElectronConfiguration {
  readonly type: "electron-configuration";
  readonly orbitals: {
    orbital: string;
    occupancy: string;
  }[];
  readonly termSymbol?: {
    multiplicity?: string;
    letter?: string;
    jValue?: string;
  };
}

export interface Electron {
  readonly type: "electron";
  readonly coefficient?: string;
  readonly charge: "-" | "+";
}

export interface EmbeddedMath {
  readonly type: "embedded-math";
  readonly source: string;
}

export interface Formula {
  readonly type: "formula";
  readonly nodes: (Molecule | Reaction | ReactionCascade | Group | Atom | Bond | ElectronConfiguration | EmbeddedMath | Text | Name | Identifier | Mechanism | Spectrum | Crystal | ZMatrix | Adduct | Electron | Cell | Polymer | Peptide | NucleicAcid | Calculation)[];
}

export interface Group {
  readonly type: "group";
  readonly nodes: (Molecule | Group | Bond | Atom)[];
  readonly multiplicity?: string;
  readonly bracket?: "paren" | "square" | "brace";
}

export interface Identifier {
  readonly type: "identifier";
  readonly value: string;
  readonly convention: "cas" | "inchi" | "inchikey" | "smiles" | "canonical-smiles" | "iupac-name" | "pubchem-cid" | "chebi" | "chembl" | "wikidata-qid";
  readonly dictRef?: string;
}

export type Node =
  | Adduct
  | Atom
  | Bond
  | Calculation
  | Cell
  | Crystal
  | ElectronConfiguration
  | Electron
  | EmbeddedMath
  | Formula
  | Group
  | Identifier
  | Mechanism
  | Molecule
  | Name
  | NucleicAcid
  | Peptide
  | Polymer
  | Provenance
  | ReactionCascade
  | Reaction
  | Spectrum
  | SubstanceRecord
  | Text
  | ZMatrix;

export interface Mechanism {
  readonly type: "mechanism";
  readonly steps?: {
    label?: string;
    reaction: Reaction;
    flows?: {
    source: string;
    target: string;
    sourceAtomMap?: string;
    targetAtomMap?: string;
  }[];
  }[];
  readonly spectators?: Molecule[];
}

export interface Molecule {
  readonly type: "molecule";
  readonly nodes: (Molecule | Group | Bond | Atom)[];
  readonly coefficient?: string;
  readonly stereo?: "R" | "S" | "E" | "Z" | "alpha" | "beta";
  readonly state?: "precipitate" | "gas";
  readonly phase?: "aqueous" | "liquid" | "solid" | "gas";
  readonly identifiers?: Identifier[];
}

export interface Name {
  readonly type: "name";
  readonly content: string;
  readonly convention?: string;
  readonly dictRef?: string;
}

export interface NucleicAcid {
  readonly type: "nucleic-acid";
  readonly name?: string;
  readonly kind: "DNA" | "RNA";
  readonly direction: "5->3" | "3->5";
  readonly N?: string;
  readonly C?: string;
  readonly bases: {
    code: string;
    modification?: string;
  }[];
}

export interface Peptide {
  readonly type: "peptide";
  readonly name?: string;
  readonly direction: "N->C" | "C->N";
  readonly N?: string;
  readonly C?: string;
  readonly residues: {
    code: string;
    modification?: string;
  }[];
}

export interface Polymer {
  readonly type: "polymer";
  readonly name?: string;
  readonly params?: {
    n?: string;
    head?: string;
    tail?: string;
    dispersity?: string;
    tacticity?: string;
    type?: string;
    ratio?: string;
  };
  readonly blocks: {
    name?: string;
    count?: string;
    nodes: (Molecule | Atom | Bond | Group)[];
  }[];
}

export interface Provenance {
  readonly type: "provenance";
  readonly source: string;
  readonly retrievedAt: string;
  readonly sourceVersion?: string;
  readonly attribution?: string;
}

export interface ReactionCascade {
  readonly type: "reaction-cascade";
  readonly steps: Reaction[];
}

export interface Reaction {
  readonly type: "reaction";
  readonly reactants: (Electron | Molecule)[];
  readonly products: (Electron | Molecule)[];
  readonly arrow?: "forward" | "reverse" | "equilibrium" | "resonance" | "donation" | "removal";
  readonly conditions?: {
    above?: string;
    below?: string;
  };
}

export interface Spectrum {
  readonly type: "spectrum";
  readonly technique?: string;
  readonly params?: {
  };
  readonly peaks?: {
    position: string;
    intensity?: string;
    multiplicity?: string;
    assignment?: string;
  }[];
}

export interface SubstanceRecord {
  readonly type: "substance-record";
  readonly preferredName?: string;
  readonly synonyms?: string[];
  readonly formula?: string;
  readonly molecularWeight?: number;
  readonly identifiers: {
    identifier: Identifier;
    provenance: Provenance;
  }[];
  readonly properties?: {
    name: string;
    value: string;
    units?: string;
    provenance: Provenance;
  }[];
}

export interface Text {
  readonly type: "text";
  readonly content: string;
}

export interface ZMatrix {
  readonly type: "zmatrix";
  readonly rows?: {
    atom: string;
    ref1?: string;
    distance?: string;
    ref2?: string;
    angle?: string;
    ref3?: string;
    dihedral?: string;
  }[];
}


// Union of every node type in the v1 model.
export type WireNode =
  | Adduct
  | Atom
  | Bond
  | Calculation
  | Cell
  | Crystal
  | Electron
  | ElectronConfiguration
  | EmbeddedMath
  | Formula
  | Group
  | Identifier
  | Mechanism
  | Molecule
  | Name
  | NucleicAcid
  | Peptide
  | Polymer
  | Provenance
  | ReactionCascade
  | Reaction
  | Spectrum
  | SubstanceRecord
  | Text
  | ZMatrix;
