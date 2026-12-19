import { RejectRentalDto } from './reject-rental.dto.js';

// Cancelling takes the same optional reason as rejecting. The checks are inherited.
export class CancelRentalDto extends RejectRentalDto {}