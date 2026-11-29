import { registerDecorator, type ValidationOptions } from 'class-validator';

export function MaxCodePoints(
    max: number,
    options?: ValidationOptions,
    normalize?: (value: string) => string,
): PropertyDecorator {
    return (target, propertyName) => {
        registerDecorator({
            name: 'maxCodePoints',
            target: target.constructor,
            propertyName: String(propertyName),
            options,
            validator: {
                validate(value: unknown): boolean {
                    return typeof value === 'string' &&
                        Array.from(normalize ? normalize(value) : value).length <= max;
                },
                defaultMessage(): string {
                    const property = options?.each ? '$property values' : '$property';
                    const suffix = normalize ? ' after normalization' : '';
                    return `${property} must contain at most ${max} Unicode code points${suffix}`;
                },
            },
        });
    };
}
