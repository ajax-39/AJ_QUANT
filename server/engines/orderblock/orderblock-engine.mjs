/**
 * OrderBlock engine adapter wrapping the untouched BoardService.
 */
export class OrderBlockEngine {
  constructor({ boardService } = {}) {
    this.id = "orderblock";
    this.name = "OrderBlock";
    this.description = "Structural order blocks, session VWAP, and relative volume ranking";
    this.sortModes = [{ id: "default", label: "OrderBlock Rank" }];
    this.defaultSort = "default";
    this.boardService = boardService;
  }

  async board(options = {}, snapshot = undefined) {
    return this.boardService.board(options, snapshot);
  }
}
