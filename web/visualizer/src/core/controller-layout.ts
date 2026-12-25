/** One line of the controller guide: a button and what it does in this scene. */
export class ControllerLayout {
  button!: string;
  description!: string;

  constructor(button: string, description: string) {
    this.button = button;
    this.description = description;
  }
}
