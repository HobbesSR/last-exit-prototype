/** One top-level member of a recorded frame's state: its name, its JSON text and that text's UTF-8 length. */
export interface RecordedMember {
  readonly name: string;
  readonly json: string;
  readonly bytes: number;
  /** A list most ticks leave alone. While one does, consecutive frames hold the same member object, so it need not be sent again. */
  readonly kept: boolean;
}

/** A frame's state as a recording stores it (docs/26): its members' JSON, in order. */
export class RecordedState {
  readonly members: readonly RecordedMember[];
  constructor(members: readonly RecordedMember[]) { this.members = members; }
  /** The state's JSON. */
  get text(): string { return `{${this.members.map(({ name, json }) => `${JSON.stringify(name)}:${json}`).join(',')}}`; }
}
