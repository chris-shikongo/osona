class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Business-rule exceptions raised by the SQL functions (see supabase/schema.sql).
const DB_ERRORS = {
  EMPTY_CART: [400, 'Your cart is empty.'],
  INVALID_QUANTITY: [400, 'Each item quantity must be between 1 and 50.'],
  PROFILE_NOT_FOUND: [409, 'Please complete your delivery profile before ordering.'],
  ZONE_NOT_SERVICED: [409, 'Delivery is not currently available in your zone.'],
  ITEM_UNAVAILABLE: [409, 'Some items are no longer available. Please review your cart.'],
  INVALID_TRANSITION: [409, 'This order cannot move to the requested status.'],
  // Admin operations
  NOT_ADMIN: [403, 'Admin access required.'],
  ORDER_NOT_FOUND: [404, 'Order not found.'],
  DRIVER_NOT_FOUND: [404, 'Rider not found.'],
  PRODUCT_NOT_FOUND: [404, 'Product not found.'],
  CATEGORY_NOT_FOUND: [400, 'Unknown category.'],
  SELF_APPROVAL: [409, 'You cannot verify payment for an order you placed yourself. Ask another admin.'],
  INVALID_PAYMENT_STATE: [409, 'The payment is not in a state that allows this action.'],
  INVALID_ORDER_STATE: [409, 'The order is not in a state that allows this action.'],
  DRIVER_OFFLINE: [409, 'This rider is offline. Set them to available first.'],
  REASON_REQUIRED: [400, 'Please give a reason (at least 3 characters).'],
  EMPTY_IMPORT: [400, 'The file has no product rows.'],
  // Rider operations
  NOT_RIDER: [403, 'This phone number is not registered as a rider. Ask the store manager to add you.'],
  RIDER_ACCOUNT_CONFLICT: [409, 'This rider record is already linked to another login. Ask the store manager for help.'],
  RIDER_HAS_DELIVERIES: [409, 'Finish your deliveries on the road before going offline.'],
  INVALID_RIDER_STATUS: [400, 'Riders can only set themselves Available or Offline.'],
  INVALID_AMOUNT: [400, 'Enter the total printed on the till receipt.'],
  RECEIPT_REQUIRED: [400, 'Take a photo of the till receipt first.'],
  // Account deletion
  OPEN_ORDERS: [409, 'You have an order that is not finished yet. You can delete your account once it is delivered or cancelled.'],
  ADMIN_ACCOUNT: [409, 'Admin accounts cannot be deleted from the app. Ask another admin to remove the account.'],
  RIDER_ACCOUNT: [409, 'Rider accounts are removed by the Osona Delivery team. Please contact them.'],
  CUSTOMER_NOT_FOUND: [404, 'No customer is registered with this number.'],
};

function fromDbError(error) {
  const known = DB_ERRORS[error?.message];
  if (!known) return null;
  let details;
  if (error.details) {
    try { details = JSON.parse(error.details); } catch { details = error.details; }
  }
  return new HttpError(known[0], error.message, known[1], details);
}

module.exports = { HttpError, fromDbError };
