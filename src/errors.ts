export class Problem extends Error {
  readonly statusCode: number
  readonly reason: string

  constructor(status: number, reason: string, detail: string) {
    super(detail)
    this.statusCode = status
    this.reason = reason
  }
}
