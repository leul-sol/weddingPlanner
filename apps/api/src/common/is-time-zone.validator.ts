import { ValidateBy, ValidationOptions, buildMessage } from 'class-validator';
import { isValidTimeZone } from '@wedlink/shared';

/** An IANA time-zone name the runtime knows, e.g. "Africa/Addis_Ababa". */
export function IsTimeZone(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isTimeZone',
      validator: {
        validate: (value: unknown) => isValidTimeZone(value),
        defaultMessage: buildMessage(
          (each) => `${each}$property must be an IANA time zone such as Africa/Addis_Ababa`,
          options,
        ),
      },
    },
    options,
  );
}
