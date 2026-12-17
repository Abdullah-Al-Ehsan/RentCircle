import { IsString, IsUUID, Matches, MaxLength } from 'class-validator';


// An ISO 8601 date and time WITH a time zone, like 2026-12-21T10:00:00Z or 2026-12-21T16:00:00+06:00.
// Without the zone the server would have to guess which one is meant, so it is refused.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const ZONE_MESSAGE = '$property must be an ISO 8601 date and time with a time zone';

// The only things a renter sends. Price, deposit, status and rules are all worked out by the server.
export class CreateRentalDto {
  @IsUUID()
  itemId!: string;

  @IsString()
  @MaxLength(40)
  @Matches(ISO_WITH_ZONE, { message: ZONE_MESSAGE })
  startAt!: string;

  @IsString()
  @MaxLength(40)
  @Matches(ISO_WITH_ZONE, { message: ZONE_MESSAGE })
  endAt!: string;
}